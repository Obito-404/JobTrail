import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import { companyRule, effectivePrefs, listPipeline, openStore, saveFavorite, syncHistory, transaction } from '../.agents/skills/jobtrail/scripts/store.mjs';
import { saveThreadSettings, setArchived, setClarifying } from '../.agents/skills/jobtrail/scripts/followups.mjs';
import { saveCompany } from '../.agents/skills/jobtrail/scripts/profile.mjs';
import { InterviewError, saveInterview } from '../.agents/skills/jobtrail/scripts/interviews.mjs';
import { dashboardTemplate, dataDirectory, readSnapshot, recordKey, messageKey } from './snapshot.mjs';
import { layoutResume, exportResumePdf } from './resume-layout.mjs';
import { extractPdfText, ResumePdfError } from './resume-pdf.mjs';
import { createMapService, MapError } from './map-service.mjs';
import { activityRequest, automationRequest, startAutomation } from './automation-service.mjs';
import { checkPlanLogin, codexLoginStatus } from '../.agents/skills/jobtrail/scripts/scheduler/executor.mjs';
import { readChatDirectory, readPendingChat, updatePendingChat } from './chat-service.mjs';
import {
  currentAttachment, previewPreferences, ProfileError, readCurrentResumePdfText, readDashboardProfile, readVersion,
  restoreVersion, saveDashboardProfile,
} from './profile-service.mjs';

export const dashboardPort = 47680;
export const databaseIdentity = directory => createHash('sha256').update(directory).digest('hex').slice(0, 20);
export const dashboardIdentity = databaseIdentity(import.meta.url + '#revision-1');

// Bundle only when the editor is opened. All code and fonts stay on this
// machine, and the offline statistics snapshot needs no editor runtime.
let editorBundle;
async function editorScript(){
  const { build }=await import('esbuild');
  const result=await build({
    entryPoints:[fileURLToPath(new URL('./resume-document.mjs',import.meta.url))],
    bundle:true,platform:'browser',format:'esm',target:'es2022',write:false,minify:true,
  });
  return result.outputFiles[0].contents;
}

const assets = {
  '/': ['index.html', 'text/html'],
  '/index.html': ['index.html', 'text/html'],
  '/assets/jobtrail.svg': ['assets/jobtrail.svg', 'image/svg+xml'],
  '/assets/enter.js': ['assets/enter.js', 'text/javascript'],
  '/assets/motion/motion.js': ['assets/motion/motion.js', 'text/javascript'],
  '/assets/motion/motion.css': ['assets/motion/motion.css', 'text/css'],
  '/assets/moments/moments.js': ['assets/moments/moments.js', 'text/javascript'],
  '/assets/moments/lib.js': ['assets/moments/lib.js', 'text/javascript'],
  '/assets/moments/cursor-spotlight/moment.js': ['assets/moments/cursor-spotlight/moment.js', 'text/javascript'],
  '/assets/moments/cursor-spotlight/moment.css': ['assets/moments/cursor-spotlight/moment.css', 'text/css'],
  '/overview.css': ['overview.css', 'text/css'],
  '/board.css': ['board.css', 'text/css'],
  '/board.js': ['board.js', 'text/javascript'],
  '/automation.js': ['automation.js', 'text/javascript'],
  '/activity.js': ['activity.js', 'text/javascript'],
  '/automation.css': ['automation.css', 'text/css'],
  '/interviews.js': ['interviews.js', 'text/javascript'],
  '/interviews.css': ['interviews.css', 'text/css'],
  '/resume.js': ['resume.js', 'text/javascript'],
  '/resume.css': ['resume.css', 'text/css'],
  '/assets/noto-sans-sc/400.woff': ['assets/noto-sans-sc/400.woff', 'font/woff'],
  '/assets/noto-sans-sc/700.woff': ['assets/noto-sans-sc/700.woff', 'font/woff'],
  '/profile.js': ['profile.js', 'text/javascript'],
  '/profile.css': ['profile.css', 'text/css'],
  '/selection.js': ['selection.js', 'text/javascript'],
  '/selection.css': ['selection.css', 'text/css'],
  '/chats.js': ['chats.js','text/javascript'],
  '/chats.css': ['chats.css','text/css'],
  '/nearby.js': ['nearby.js', 'text/javascript'],
  '/node_modules/vue/dist/vue.global.prod.js': ['node_modules/vue/dist/vue.global.prod.js', 'text/javascript'],
  '/node_modules/gcoord/dist/gcoord.global.prod.js': ['node_modules/gcoord/dist/gcoord.global.prod.js', 'text/javascript'],
  '/node_modules/leaflet.markercluster/dist/leaflet.markercluster.js': ['node_modules/leaflet.markercluster/dist/leaflet.markercluster.js', 'text/javascript'],
  '/node_modules/leaflet.markercluster/dist/MarkerCluster.css': ['node_modules/leaflet.markercluster/dist/MarkerCluster.css', 'text/css'],
  '/node_modules/leaflet/dist/leaflet.js': ['node_modules/leaflet/dist/leaflet.js', 'text/javascript'],
  '/node_modules/leaflet/dist/leaflet.css': ['node_modules/leaflet/dist/leaflet.css', 'text/css'],
};

for (const face of ['mona-sans', 'geist-mono']) {
  const path = 'node_modules/@fontsource-variable/' + face + '/files/' + face + '-latin-wght-normal.woff2';
  assets['/' + path] = [path, 'font/woff2'];
}

async function readBody(req, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new MapError('提交的数据过长。', 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

async function jsonBody(req, limit = 16_384) {
  if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
    throw new MapError('需要 JSON 数据。', 415);
  }
  const bytes = await readBody(req, limit);
  try {
    const value = JSON.parse(bytes.toString('utf8'));
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch {
    // Invalid request data is reported by the handler.
  }
  throw new MapError('无法读取提交的数据。');
}

function json(res, body, status = 200) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(body));
}

export function createDashboardServer(directory, { execute, checkLogin, watchPlan = true } = {}) {
  // Only the built-in worker needs a local Codex login. Demo and tests use an injected executor.
  const check = checkLogin ?? (execute ? () => ({status:'ready',message:'演示模式，不执行后台任务'}) : codexLoginStatus);
  const map = createMapService(directory);
  let places = new Map();

  function dashboard(since, day) {
    const snapshot = readSnapshot(directory,since,day);
    if (!snapshot) return null;
    places = new Map(snapshot.workplaceJobs.flatMap(job =>
      job.places.map(place => [place.id, { ...place, city: job.city }])));
    return snapshot;
  }

  function getPlace(id) {
    if (!places.has(id)) dashboard();
    const place = places.get(id);
    if (!place) throw new MapError('这个工作地点已不在本地岗位中。', 404);
    return place;
  }

  function edit(work) {
    const db = openStore(DatabaseSync, directory, true);
    try { return transaction(db,()=>work(db)); }
    finally { db.close(); }
  }

  function changeRecord(input) {
    edit(db=>{
      const item = listPipeline(db, null, null, [], {includeUnlinked:true}).find(row => recordKey(row) === input.key);
      if (!item) throw new MapError('这条记录已变化，请刷新后重试。', 409);
      if (input.action === 'handled' && item.threadId && item.needsReply) {
        if (!input.messageKey || messageKey(item) !== input.messageKey) throw new MapError('有新消息，请刷新后查看。',409);
        saveThreadSettings(db,{ ...item, handledId:item.latestMessageId });
      } else if (input.action === 'clarify' && typeof input.clarifying === 'boolean') {
        if (item.currentStage !== 'rejected' || input.messageKey !== messageKey(item) || input.stageAt !== item.stageCheckedAt) throw new MapError('进展已更新，请刷新。',409);
        setClarifying(db,item,input.clarifying);
      } else if (input.action === 'archive' && !item.interview && typeof input.archived === 'boolean') {
        if (input.messageKey !== messageKey(item)) throw new MapError('会话已更新，请刷新。',409);
        setArchived(db,item,input.archived);
      } else if (input.action === 'company' && item.company && item.company === input.company
        && ['blocked','avoid','prefer','remove'].includes(input.mode)) {
        saveCompany(db, { name: item.company, mode: input.mode });
      } else if (input.action === 'stop' && item.threadId && typeof input.stopped === 'boolean') {
        saveThreadSettings(db, { ...item, stopped: input.stopped });
      } else {
        throw new MapError('请核对所选公司或会话。');
      }
    });
    return dashboard();
  }

  function changeListing(input) {
    if (typeof input.platform !== 'string' || typeof input.id !== 'string' || !input.company) {
      throw new MapError('请选择本地岗位。');
    }
    const compact = edit(db=>{
      if (input.action === 'applied') {
        const saved = db.prepare('SELECT body FROM jobs WHERE platform=? AND job_id=?').get(input.platform, input.id);
        const job = saved && JSON.parse(saved.body);
        if (!job || job.company !== input.company) throw new MapError('岗位已变化，请刷新。',409);
        const pipeline = listPipeline(db,input.platform,null,[]);
        if (pipeline.some(r=>r.jobId===input.id)) throw new MapError('已有记录，请在投递与沟通中查看。',409);
        const accounts = [...new Set(pipeline.map(r=>r.account))];
        const account = (typeof input.account === 'string' && input.account.trim()) || (accounts.length===1 && accounts[0]);
        if (!account) throw new MapError('请填写该平台对应的账号标识。',400);
        const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(new Date());
        if (!input.date || input.date>today) throw new MapError('请核对实际投递日期。');
        try {
          syncHistory(db,[{ platform:job.platform, jobId:job.id, account, eventDate:input.date, company:job.company,
            title:job.title, jobUrl:job.url, evidence:'本人在本地看板确认已投递' }], { insertOnly:true });
        } catch(error) { throw new MapError(error.message); }
      } else if (input.action === 'favorite' && typeof input.favorite === 'boolean') {
        try {
          const change = saveFavorite(db, input);
          if (input.compact === true) return { favorite:change };
        }
        catch { throw new MapError('未能更新收藏，请刷新后重试。', 409); }
      } else if (input.action === 'block' && typeof input.blocked === 'boolean') {
        const row = db.prepare('SELECT body FROM jobs WHERE platform=? AND job_id=?').get(input.platform, input.id);
        const job = row && JSON.parse(row.body);
        if (!job || input.company !== job.company) throw new MapError('公司已变化，请刷新。', 409);
        const rule = companyRule(job, effectivePrefs(db));
        if (rule?.source === 'interview') throw new MapError('请在「面试」中修改结果。', 409);
        if (input.blocked && rule?.mode !== 'blocked') saveCompany(db, { name: job.company, mode: 'blocked' });
        if (!input.blocked && rule?.mode === 'blocked') saveCompany(db, { name: rule.name, mode: 'remove' });
      } else throw new MapError('请核对收藏或屏蔽操作。');
    });
    return compact ?? dashboard();
  }

  function changeInterview(input) {
    const saved = edit(db=>{
      const keys = input.recordKeys ?? (input.recordKey ? [input.recordKey] : []);
      if (!Array.isArray(keys) || keys.some(k=>typeof k !== 'string') || new Set(keys).size !== keys.length) {
        throw new InterviewError('请选择有效的投递记录。');
      }
      const records = keys.length ? listPipeline(db, null, null, [], {includeUnlinked:true}) : [];
      const jobs = db.prepare('SELECT body FROM jobs WHERE platform=? AND job_id=?');
      const sources = keys.map(key => {
        const row = records.find(r => recordKey(r) === key);
        if (!row?.company) throw new InterviewError('岗位记录已变化，请刷新后重试。',409);
        const savedJob = row.jobId && jobs.get(row.platform,row.jobId);
        return { ...row, city: savedJob ? JSON.parse(savedJob.body).location : null };
      });
      return saveInterview(db, input, sources);
    });
    return { ...dashboard(), savedInterviewId: saved.id };
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', [
      "default-src 'self'",
      "script-src 'self' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "connect-src 'self' https://webrd01.is.autonavi.com https://webrd02.is.autonavi.com https://webrd03.is.autonavi.com https://webrd04.is.autonavi.com",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join('; '));
    try {
      const host = '127.0.0.1:' + server.address().port;
      const origin = 'http://' + host;
      if (req.headers.host !== host) return json(res, { error: '请从本机看板地址打开。' }, 403);
      const url = new URL(req.url, origin);
      const path = url.pathname;
      if (path === '/api/profile' || path.startsWith('/api/profile/')) {
        res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
        if (req.headers['x-jobtrail-profile'] !== '1' || (req.headers.origin && req.headers.origin !== origin)
          || (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin')) {
          return json(res, { error: '请从本机看板打开档案。' }, 403);
        }
        if (req.method === 'GET' && path === '/api/profile/automation') return json(res, automationRequest(directory));
        if (req.method === 'GET' && path === '/api/profile/automation/codex') return json(res, await check());
        if (req.method === 'GET' && path === '/api/profile/automation/activity') return json(res,activityRequest(directory,url.searchParams));
        if (req.method === 'GET' && path === '/api/profile/preferences') {
          const {resume,history,...preferences}=readDashboardProfile(directory);
          return json(res,preferences);
        }
        if (req.method === 'GET' && path === '/api/profile') return json(res, readDashboardProfile(directory));
        if (req.method === 'GET' && path === '/api/profile/chats') {
          if (url.searchParams.has('pending')) return json(res,readPendingChat(directory,url.searchParams.get('pending')));
          return json(res, readChatDirectory(directory,url.searchParams.get('key')));
        }
        if (req.method === 'GET' && path === '/api/profile/pdf-text') {
          return json(res, await readCurrentResumePdfText(directory, url.searchParams.get('id')));
        }
        if (req.method === 'GET' && path === '/api/profile/version') {
          return json(res, readVersion(directory, url.searchParams.get('id')));
        }
        if (req.method === 'GET' && ['/api/profile/attachment','/api/profile/version/attachment'].includes(path)) {
          const bytes = currentAttachment(directory, url.searchParams.get('id'), { history: path === '/api/profile/version/attachment' });
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment' });
          return res.end(bytes);
        }
        if (req.method === 'POST' && req.headers.origin === origin) {
          if (path === '/api/profile/import-pdf') {
            if (req.headers['content-type']!=='application/pdf') throw new ProfileError('请选择 PDF 文件。',415);
            return json(res,await extractPdfText(await readBody(req,12*1024*1024)));
          }
          const input = await jsonBody(req, 512 * 1024);
          if (path === '/api/profile/automation') {
            try {
              await checkPlanLogin(input, check);
              const info = automationRequest(directory, input);
              if (!Object.hasOwn(input,'intervals') && !Object.hasOwn(input,'setOutbound')) server.emit('plan-saved', input);
              return json(res, info);
            }
            catch (error) {
              if (error.code || error instanceof TypeError) throw new MapError('无法保存，请检查计划设置和本地数据库。');
              throw new MapError(error.message);
            }
          }
          if (path === '/api/profile/resume-layout') return json(res,layoutResume(input));
          if (path === '/api/profile/resume-pdf') {
            const bytes=await exportResumePdf(input);
            res.writeHead(200,{'Content-Type':'application/pdf','Content-Length':bytes.length,
              'Content-Disposition':'attachment; filename="resume.pdf"'});
            return res.end(bytes);
          }
          if (path === '/api/profile/preferences') {
            const {resume,history,...preferences}=saveDashboardProfile(directory,{preferences:input.preferences,versions:input.versions});
            return json(res,preferences);
          }
          if (path === '/api/profile/chats') {
            updatePendingChat(directory,input);
            return json(res,dashboard());
          }
          if (path === '/api/profile/preview') return json(res, previewPreferences(directory, input));
          if (path === '/api/profile/restore') return json(res, restoreVersion(directory, input));
          if (path === '/api/profile') {
            const pdf = input.resume?.pdfDraft === true ? await readCurrentResumePdfText(directory, input.resume.id) : null;
            return json(res, saveDashboardProfile(directory, input, pdf));
          }
        }
        return json(res, { error: '请从本机看板修改档案。' }, 403);
      }

      if (req.method === 'GET') {
        if (path === '/api/health') return json(res, { app: 'jobtrail-dashboard', database: databaseIdentity(directory), dashboard:dashboardIdentity });
        if (path === '/api/dashboard') {
          const snapshot = dashboard(url.searchParams.get('since'),url.searchParams.get('day'));
          if (!snapshot) return res.writeHead(204).end();
          return json(res,snapshot);
        }
        if (path === '/api/map') return json(res, map.state());
        if(path==='/resume-document.mjs'){
          editorBundle??=editorScript().catch(error=>{editorBundle=null;throw error;});
          const body=await editorBundle;
          res.writeHead(200,{'Content-Type':'text/javascript; charset=utf-8'});
          return res.end(body);
        }
        const asset = Object.hasOwn(assets, path) ? assets[path] : null;
        if (asset) {
          const [name, type] = asset;
          // The generated offline snapshot may belong to another --data-dir.
          const body = await readFile(name === 'index.html' ? dashboardTemplate : new URL('./' + name, import.meta.url));
          res.writeHead(200, { 'Content-Type': type.startsWith('text/') ? type + '; charset=utf-8' : type });
          return res.end(body);
        }
      }

      if (req.method === 'POST' && (path.startsWith('/api/map/') || ['/api/record','/api/listing','/api/interview'].includes(path))) {
        if (req.headers.origin !== origin) return json(res, { error: '请从本机看板操作。' }, 403);
        const input = await jsonBody(req, path === '/api/interview' ? 512 * 1024 : undefined);
        if (path === '/api/record') return json(res, changeRecord(input));
        if (path === '/api/listing') return json(res, changeListing(input));
        if (path === '/api/interview') return json(res, changeInterview(input));
        if (path === '/api/map/home') return json(res, map.saveHome(input));
        if (path === '/api/map/key') return json(res, map.saveKey(input));
        if (path === '/api/map/search') return json(res, { matches: await map.searchAddress(input) });
        if (path === '/api/map/locate') return json(res, { point: await map.locateWorkplace(getPlace(input.id)) });
        if (path === '/api/map/pin') return json(res, { point: map.pinWorkplace(getPlace(input.id), input) });
      }
      return json(res, { error: '页面或数据入口不存在。' }, 404);
    } catch (error) {
      if (error instanceof ResumePdfError) return json(res,{error:error.message},400);
      if (error instanceof ProfileError) return json(res, { error: error.message, conflicts: error.conflicts }, error.status);
      if (error instanceof MapError || error instanceof InterviewError) return json(res, { error: error.message }, error.status);
      return json(res, { error: '本地看板暂时无法读取数据，请重新打开。' }, 500);
    }
  });
  startAutomation(server, directory, execute, watchPlan);
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values } = parseArgs({ options: { 'data-dir': { type: 'string' }, port: { type: 'string' }, secondary: { type:'boolean' } } });
  const port = values.port === undefined ? dashboardPort : Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid dashboard port.');
  const server = createDashboardServer(dataDirectory(values['data-dir']), {watchPlan: !values.secondary});
  server.listen(port, '127.0.0.1', () => {
    process.stdout.write('http://127.0.0.1:' + server.address().port + '/\n');
  });
}

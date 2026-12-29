(() => {
  'use strict';
  const stages = {
    waiting: '待 HR 回复', talking: '沟通中', interview: '面试邀约', rejected: '明确拒绝',
    archived:'已结束沟通', unanswered: '长期未回复', unknown: '进展待核实',
  };
  const recordStage = row => row.currentStage ?? row.interview?.status ?? row.stage ?? 'unknown';
  const stageFilters = {
    waiting: stages.waiting, talking: stages.talking, meeting_upcoming: '待面试', meeting_waiting: '等结果', meeting_offer: 'Offer', meeting_done: '面试已结束',
    rejected: stages.rejected, archived: stages.archived, unanswered: stages.unanswered, unknown: stages.unknown,
  };
  function filterStage(row) {
    const stage = recordStage(row);
    return stage === 'interview' || row.interview ? 'meeting_' + window.JobTrailInterviews.statusGroup(stage) : stage;
  }
  const flags = {
    read: '已读未回', reply: '来信待查看', followup: '可跟进', missing: '缺少详情',
    closed: '已下架', stopped: '已停止跟进', blocked: '不再推荐',
  };
  const recordActions = { sent: '已发简历', contact_only: '只开聊', other: '其他记录' };
  const actions = { apply: '正式投递', resume_sent: '会话发简历', contact: '主动开聊', message: '发消息' };
  const results = { verified: '已确认', pending: '提交待核实', failed: '未成功' };
  const fallbackPlatforms = { '51job': '前程无忧', boss: 'BOSS 直聘', liepin: '猎聘', zhaopin: '智联招聘' };
  const defaults = { savedJobs: 0, records: [], events: [], interviews: [], workplaceJobs: [], activityJobs: [], latest: {}, platformStats: {} };
  const filters = () => ({ query: '', platform: '', city: '', stage: '', flag: '', kind: '', result: '', order: 'recent' });
  const number = new Intl.NumberFormat('zh-CN');
  const wall = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short' });
  const hasResume = record => Boolean(record.applied || record.resumeSent);
  const contactOnly = record => record.contacted && !hasResume(record);
  // A record can have several confirmed actions. Use one category for the list and keep each event in the history.
  const actionGroup = row => hasResume(row) ? 'sent' : row.contacted ? 'contact_only' : 'other';
  const marked = (row, flag) => {
    switch (flag) {
      case 'read': return row.read === true;
      case 'reply': return row.needsReply;
      case 'followup': return row.followupReady;
      case 'missing': return !row.hasDetail && row.availability !== 'closed';
      case 'closed': return row.availability === 'closed';
      case 'stopped': return row.stopped;
      case 'blocked': return row.companyMode === 'blocked' && !row.interviewExcluded;
      default: return false;
    }
  };
  const requestedView = () => {
    const hash=location.hash?.slice(1);
    if(hash==='chats')return 'records';
    if(hash==='profile')return 'resume';
    if(['greetings','companies','preferences-overview','preferences-edit'].includes(hash))return 'preferences';
    return ['resume','preferences','analysis','nearby','jobs','catalog','ended','records','interviews','automation'].includes(hash)?hash:'progress';
  };

  const navigation={progress:'今天',jobs:'机会池',records:'投递与沟通',interviews:'面试与 Offer',ended:'已结束',analysis:'复盘'};
  const defaultScope = view => ({ jobs:'pool', ended:'ended', catalog:'all' })[view];
  // Daily totals use the platform action day in China. Import time can be months later.
  function activity(snapshot, days) {
    const today = snapshot.summary?.day || wall.format(new Date(snapshot.generatedAt || Date.now())).slice(0, 10);
    const end = Date.parse(today);
    const counts = new Map();
    for (const event of snapshot.events) {
      if (!event.date || event.result !== 'verified' || !['apply','resume_sent'].includes(event.kind)) continue;
      counts.set(event.date, (counts.get(event.date) || 0) + 1);
    }
    const points = Array.from({ length: days }, (_, index) => {
      const date = new Date(end - (days - index - 1) * 86400000).toISOString().slice(0, 10);
      return { date, count: counts.get(date) || 0, label: date.slice(5).replace('-', '/'), x: index * 100 / (days - 1) };
    });
    const maximum = Math.max(1, ...points.map(point => point.count));
    const scale = 10 ** Math.floor(Math.log10(maximum / 4));
    const step = Math.max(1, Math.ceil(maximum / 4 / scale) * scale);
    const ticks = [4, 3, 2, 1, 0].map(n => n * step);
    // Horizontal tangents keep the curve between adjacent samples, including zero days.
    let path = '';
    for (const [i, point] of points.entries()) {
      point.y = 100 - point.count * 100 / ticks[0];
      if (!i) path = 'M0,' + point.y;
      else {
        const previous = points[i - 1];
        const control = (point.x - previous.x) * .4;
        path += ' C' + (previous.x + control) + ',' + previous.y + ' ' + (point.x - control) + ',' + point.y
          + ' ' + point.x + ',' + point.y;
      }
    }
    const labels = Array.from({length: 7}, (_, i) => points[Math.round(i * (days - 1) / 6)]);
    return { points, labels, path, ticks, total: points.reduce((n, point) => n + point.count, 0) };
  }

  Vue.createApp({
    data() {
      return {
        snapshot: { ...defaults, ...JSON.parse(document.getElementById('jobtrail-data').textContent) },
        connected: location.protocol !== 'file:', loadError: '', refreshing: false, expandedTasks: {},
        checking:false, refreshRequested:false, viewsRevision:null, lastPlanCheck:0,
        navigation, period: 14, pointIndex: null,
        view: requestedView(), drafts:{resume:false,preferences:false,automation:false}, mode: 'records', filters: filters(), page: 0, pageSize: 20,
        automation:null, automationError:'', automationRequest:0, decisionPending:false, decisionNotice:'',
        outboundBusy:false, outboundError:'',
        reviewLabels:{apply:'投递简历',greet:'首次开聊',reply:'回复 HR',followup:'跟进'},
        stages, stageFilters, recordStage, flags, results, moreFilters: false, detailItem: null, detailMode: 'records',
        saving: false, recordNotice: '', dimension: 'platform', insightLimit: 12, insightOrder: 'count',
        fullList:false, registration:null, funnelLabels:{sent:'已投递',replies:'有回复',interviews:'进入面试',offers:'拿到 Offer',onboarded:'已入职'}, jobScope: defaultScope(requestedView()) || 'pool', jobContext: {}, mapContext: null, listingNotice: '',
        dimensions: { platform: '平台', salary: '月薪下限', role: '岗位方向', area: '工作区域' },
        companyModes: { remove: '无偏好', prefer: '感兴趣，优先推荐', avoid: '不感兴趣，降低优先级', blocked: '不再推荐' },
        matches: { high: '高度匹配', medium: '部分匹配', low: '匹配度低', review: '匹配待核实' },
        availability: { open: '在招', closed: '已下架', unknown: '在招情况待核实' },
      };
    },
    mounted() {
      window.addEventListener('hashchange', this.readView);
      if (this.view==='automation') this.loadAutomation();
      else this.reloadDashboard();
      if (this.connected) {
        this.autoTimer = setInterval(this.pollDashboard,5000);
        document.addEventListener('visibilitychange',this.pollDashboard);
      }
      if (location.hash === '#chats') this.$refs.chats?.open();
    },
    beforeUnmount() {
      window.removeEventListener('hashchange', this.readView);
      document.removeEventListener('visibilitychange',this.pollDashboard);
      clearInterval(this.autoTimer);
      this.connected = false;
    },
    computed: {
      autoProblem() {
        if (this.automationError) return this.automationError;
        if (this.automation?.changed.length) return '账号或偏好已变化，请核对平台';
        if (this.automation?.worker?.error) return this.automation.worker.error;
        const issues = this.automation?.issues || [];
        return [...new Set(issues.map(i => (this.platforms[i.platform] || i.platform) + ' · ' + i.reason))].join('，');
      },
      dayMetrics() {
        const total = this.dailyOverview?.rows.at(-1);
        const day=this.snapshot.summary?.day;
        const replies=new Set(this.snapshot.records.filter(r=>r.lastInboundAt && this.pretty(r.lastInboundAt).slice(0,10)===day)
          .map(r=>r.chatKey || r.key));
        return [['搜到岗位',total?.found],['符合条件',total?.matched],['已发简历',total?.sent],
          ['仅沟通',total?.contactOnly],['收到来信的会话',replies.size],['待面试',this.activeInterviews.filter(r=>r.status==='scheduled').length]];
      },
      trend() { return activity(this.snapshot, this.period); },
      point() { return this.trend.points[this.pointIndex] || this.trend.points.at(-1); },
      localStamp() { return this.snapshot.generatedAt ? this.pretty(this.snapshot.generatedAt) : ''; },
      loading() { return this.view!=='automation' && this.connected && !this.snapshot.generatedAt && !this.loadError; },
      interviewLabels() { return this.snapshot.interviewLabels ?? {}; },
      activeInterviews() { return this.snapshot.interviews.filter(row => !row.ended); },
      todayLabel(){
        const date=this.snapshot.summary?.day||wall.format(new Date()).slice(0,10);
        return Number(date.slice(5,7))+'月'+Number(date.slice(8))+'日　周'+'日一二三四五六'[new Date(date).getUTCDay()];
      },
      jobListItems() { return [...this.snapshot.workplaceJobs, ...(this.snapshot.activityJobs ?? [])]; },
      lifecycleCounts() {
        const counts = {jobs:0, records:0, interviews:0, ended:0};
        for (const job of this.snapshot.workplaceJobs) {
          if (job.lifecycle) counts[job.lifecycle.group]++;
        }
        return counts;
      },
      mapJobs() {
        if (!this.mapContext) return this.snapshot.workplaceJobs;
        const { scope, reviewCategory, reviewDisposition, exclusionCategory, view, favoriteOnly, endReason, untracked } = this.mapContext;
        return window.JobTrailJobDates.datedJobs(this.snapshot.workplaceJobs, { ...this.mapContext, allowReviewCategories:this.snapshot.allowReviewCategories }).filter(job =>
          (view !== 'jobs' || (job.lifecycle?.group==='jobs' && (scope==='pool' || job.lifecycle.phase===scope)))
          && (view !== 'ended' || (job.lifecycle?.group==='ended' && (!endReason || job.lifecycle.label===endReason)))
          && (!favoriteOnly || job.favoriteAt) && (!untracked || !job.tracked)
          && (!['matched','review','excluded','already','unassessed'].includes(scope) || job.assessment.status === scope)
          && (scope !== 'review' || !reviewCategory || (job.reviewCategories.length ? job.reviewCategories : ['其他']).includes(reviewCategory))
          && (scope !== 'review' || !reviewDisposition || (reviewDisposition === 'allowed') === job.reviewAllowed)
          && (scope !== 'excluded' || !exclusionCategory || job.exclusionCategory === exclusionCategory));
      },
      dailyOverview() {
        const report = this.snapshot.dailyReport;
        if (!report) return null;
        const searches = new Map(report.search.platforms.map(row => [row.platform, row]));
        const applications = new Map(report.apply.platforms.map(row => [row.platform, row]));
        const hasSearch = report.searchRounds > 0;
        const hasApply = report.applyRounds > 0 || report.apply.total.outsidePlan > 0;
        const overviewRow = (platform, name, search, apply) => ({
          platform, name, found: search?.found ?? null, missingId: search?.missingId ?? 0, already: search?.final.already ?? 0,
          matched: search?.final.matched ?? null,
          review: search?.final.review ?? null, reviewAllowed: search?.reviewAllowed ?? 0, excluded: search?.final.excluded ?? null, unassessed: search?.final.unassessed ?? null,
          reviewDetail: search?.reviewCategories?.map(reason => `${reason.label} ${number.format(reason.count)}`).join(' · ') || null,
          sent: apply?.sent ?? null, contactOnly: apply?.contactOnly ?? null,
          pending: apply ? apply.pending + apply.failed + apply.unprocessed : null,
          pendingDetail: apply ? `待核实 ${number.format(apply.pending)} · 失败 ${number.format(apply.failed)} · 未处理 ${number.format(apply.unprocessed)}` : null,
        });
        const reviewCategories = report.search.total.reviewCategories ?? [];
        return {
          hasData: hasSearch || hasApply,
          reviewCategories,
          multipleReviewReasons: reviewCategories.reduce((sum, category) => sum + category.count, 0) > report.search.total.final.review,
          rows: [
            ...Object.entries(this.platforms).map(([platform, name]) => overviewRow(platform, name, searches.get(platform), applications.get(platform))),
            overviewRow(null, '合计', hasSearch ? report.search.total : null, hasApply ? report.apply.total : null),
          ],
        };
      },
      dailyGroups(){
        const day=this.snapshot.summary?.day||wall.format(new Date()).slice(0,10);
        const meetings=this.snapshot.interviews;
        const records=this.snapshot.records;
        const booked=meetings.filter(r=>['scheduled','interviewing'].includes(r.status));
        return [
          {key:'today',name:'今天的面试',action:'看安排',rows:booked.filter(r=>r.date===day)},
          {key:'upcoming',name:'接下来的面试',action:'看安排',rows:booked.filter(r=>r.date>day).slice(0,3)},
          {key:'reply',name:'HR 来信',action:'查看沟通',rows:records.filter(r=>r.needsReply && !r.clarifying && r.lifecycle?.group!=='ended').sort((a,b)=>(b.lastInboundAt||'').localeCompare(a.lastInboundAt||''))},
          {key:'confirm',name:'待确认',action:'更新进展',rows:meetings.filter(r=>['interview','passed','needs_review'].includes(r.status)||booked.includes(r)&&(!r.date||r.date<day))},
          {key:'clarify',name:'待澄清',action:'查看沟通',rows:records.filter(r=>r.clarifying)},
          {key:'followup',name:'可跟进',action:'查看沟通',rows:records.filter(r=>r.followupReady && !['ended','interviews'].includes(r.lifecycle?.group) && r.lifecycle?.phase!=='pending')},
          {key:'offer',name:'待决定',action:'查看 Offer',rows:meetings.filter(r=>r.status==='offer')},
          {key:'matches',name:'可投递',action:'查看岗位',rows:this.snapshot.workplaceJobs.filter(job=>job.lifecycle ? job.lifecycle.phase==='ready' : job.newMatched)},
        ].filter(group=>group.rows.length);
      },
      expandedRecords(){return this.fullList || this.mode==='events'|| Boolean(this.filters.stage||this.filters.flag||this.filters.kind||this.filters.query||this.filters.platform);},
      missingSetup() {
        return this.snapshot.setup && !this.snapshot.setup.resume ? ['简历', ...this.missingPreferences] : this.missingPreferences;
      },
      missingPreferences() {
        const labels = { locations:'工作地点', roles:'岗位方向', salary:'薪酬范围', platforms:'求职平台' };
        return Object.keys(labels).filter(id => this.snapshot.setup?.[id] === false).map(id => labels[id]);
      },
      gettingStarted() {
        const s = this.snapshot;
        return this.connected && s.setup && !s.savedJobs && !s.records.length && !s.events.length && !s.interviews.length
          && !s.summary?.unlinkedReview && !s.dailyReport?.searchRounds && !s.dailyReport?.applyRounds && !s.dailyReport?.apply.total.outsidePlan;
      },
      breakdown() {
        const rows = this.snapshot.effectiveness?.[this.dimension] ?? [];
        const key = this.insightOrder;
        return [...rows].sort((a,b) => (b[key] ?? -1) - (a[key] ?? -1) || b.count - a.count);
      },
      overview() { return this.snapshot.effectiveness?.total; },
      companyReview() { return this.snapshot.effectiveness?.companies; },
      platforms() {
        const entries = Object.entries(this.snapshot.platformStats);
        return entries.length ? Object.fromEntries(entries.map(([id, item]) => [id, item.name])) : fallbackPlatforms;
      },
      metrics() {
        const records = this.snapshot.records;
        return [
          { label: '已发简历', icon: 'send', kind: 'sent', value: records.filter(hasResume).length },
          { label: '只开聊', icon: 'message-circle', kind: 'contact_only', value: records.filter(contactOnly).length },
          { label: '待 HR 回复', icon: 'clock-3', stage: 'waiting', value: records.filter(row => recordStage(row) === 'waiting').length },
          { label: '面试进展', icon: 'calendar-check', stage: 'interview', value: this.activeInterviews.length },
        ];
      },
      pendingCount() { return this.snapshot.events.filter(row => row.result === 'pending').length; },
      groups() {
        const groups = Object.entries(this.platforms).map(([id, name]) => ({
          id, name, records: this.snapshot.records.filter(row => row.platform === id),
        }));
        return groups.sort((a,b) => b.records.length - a.records.length).map(group => {
          const stats = this.snapshot.platformStats[group.id];
          const counts = stats?.stages ?? Object.fromEntries(Object.keys({ ...stages, ...this.interviewLabels }).map(stage =>
            [stage, group.records.filter(row => recordStage(row) === stage).length]));
          return {
            ...group,
            sent: stats?.resumesSent ?? group.records.filter(hasResume).length,
            saved: stats?.savedJobs ?? '—', checked: this.snapshot.latest[group.id],
            description: Object.entries(counts).filter(([,count]) => count)
              .map(([stage,count]) => (stages[stage] || this.interviewLabels[stage]) + ' ' + count).join(' · ') || '暂无进展',
          };
        });
      },
      cities() {
        const all = [...this.snapshot.records, ...this.snapshot.events].map(row => row.city).filter(Boolean);
        return [...new Set(all)].sort((a,b) => a.localeCompare(b, 'zh-CN'));
      },
      kindOptions() { return Object.entries(this.mode === 'events' ? actions : recordActions); },
      rows() {
        const f = this.filters;
        const query = f.query.trim().toLocaleLowerCase();
        const items = this.snapshot[this.mode].filter(row => {
          if (f.platform && row.platform !== f.platform) return false;
          if (f.city && (row.city ?? '?') !== f.city) return false;
          if (query && ![row.company, row.title].join(' ').toLocaleLowerCase().includes(query)) return false;
          if (this.mode === 'events') return (!f.kind || row.kind === f.kind) && (!f.result || row.result === f.result);
          if (!f.stage && ['unanswered','archived'].includes(recordStage(row))) return false;
          if (f.stage && f.stage !== 'all' && filterStage(row) !== f.stage && recordStage(row) !== f.stage) return false;
          if (f.flag && !marked(row, f.flag)) return false;
          return !f.kind || actionGroup(row) === f.kind;
        });
        const direction = f.order === 'recent' ? -1 : 1;
        return items.sort((a,b) => {
          if (f.order === 'nearest') return (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity) || b.id - a.id;
          const [ad,at] = this.dates(a);
          const [bd,bt] = this.dates(b);
          if (!ad || !bd) return Number(!ad) - Number(!bd) || b.id - a.id;
          return direction * ad.localeCompare(bd) || Number(!at) - Number(!bt)
            || direction * ((at ?? '').localeCompare(bt ?? '') || a.id - b.id);
        });
      },
      pages() { return Math.max(1, Math.ceil(this.rows.length / this.pageSize)); },
      pageRows() { return this.rows.slice(this.page * this.pageSize, (this.page + 1) * this.pageSize); },
      eventsById() { return new Map(this.snapshot.events.map(event => [event.id, event])); },
      detailRecord() {
        return this.detailMode === 'records' ? this.detailItem : this.snapshot.records[this.detailItem?.record ?? -1];
      },
      detailListing() {
        const row = this.detailRecord;
        return row?.listingId && this.snapshot.workplaceJobs.find(job =>
          job.platform === row.platform && job.id === row.listingId);
      },
      detailEvents() {
        if (!this.detailItem) return [];
        if (this.detailMode === 'events') return [this.detailItem];
        return this.detailItem.events.map(id => this.eventsById.get(id)).filter(Boolean)
          .sort((a,b) => (b.date ?? '').localeCompare(a.date ?? '') || (b.at ?? '').localeCompare(a.at ?? '') || b.id - a.id);
      },
    },
    watch: {
      pages(pages) { this.page = Math.min(this.page, pages - 1); },
      view(value, previous) {
        if (value==='automation') this.loadAutomation();
        else if (previous==='automation') this.reloadDashboard(false);
      },
    },
    methods: {
      inspectDate(event) {
        if (event.pointerType !== 'mouse') return;
        const fraction = Math.max(0, Math.min(1, event.offsetX / event.target.clientWidth));
        this.pointIndex = Math.round(fraction * (this.period - 1));
      },
      leaveChart(event) {
        if (event.pointerType === 'mouse' && !event.target.matches(':focus-visible')) this.pointIndex = null;
      },
      readView() {
        if (location.hash === '#top') return;
        this.view = requestedView();
        if (defaultScope(this.view)) { this.jobContext = {}; this.jobScope = defaultScope(this.view); }
        if(this.view==='records'){ this.mode='records';this.filters=filters();this.fullList=false; }
        if (location.hash === '#chats') this.$refs.chats?.open();
        else {
          this.$refs.chats?.close();
          if (['#greetings','#companies'].includes(location.hash)) {
            this.$refs.profile?.openPreferenceSection(location.hash.slice(1));
          }
          if (['#preferences','#preferences-overview','#preferences-edit'].includes(location.hash)) this.$refs.profile?.setOverview(location.hash !== '#preferences-edit');
        }
      },
      chooseView(view, scope = defaultScope(view)) {
        this.listingNotice = '';
        if (defaultScope(view)) { this.jobScope = scope; this.jobContext = {}; }
        if (view === 'nearby') this.mapContext = null;
        this.view = view;
        if (this.connected) history.replaceState(null, '', view === 'progress' ? './' : '#' + view);
        if (view === 'preferences') this.$refs.profile?.setOverview(true);
        window.scrollTo(0, 0);
      },
      openDailyJobs(platform, scope = 'all', dateSource = 'search', applicationFilter = '', reviewCategory = '') {
        const date = this.snapshot.dailyReport?.day ?? this.snapshot.summary?.day;
        this.chooseView('catalog', scope);
        this.jobContext = { platform: platform ?? '', dateFrom: date, dateTo: date, dateSource, applicationFilter, reviewCategory };
      },
      async toggleOutbound() {
        if (this.outboundBusy || !this.automation?.outbound) return;
        const {paused,revision}=this.automation.outbound;
        if (paused && !window.confirm('按已有授权恢复投递、开聊、回复和跟进？旧的待执行确认需要重新批准。')) return;
        this.outboundBusy=true;
        this.outboundError='';
        try {
          const result=await window.JobTrailProfileRequest({setOutbound:{paused:!paused,revision}},'/automation');
          this.updateAutomation(result);
          this.decisionNotice='';
        } catch(error) {
          this.outboundError=error.message;
          await this.loadAutomation();
        } finally { this.outboundBusy=false; }
      },
      async decideReview(item,decision) {
        if (this.decisionPending) return;
        this.decisionPending=true;
        try {
          const result=await window.JobTrailProfileRequest({id:item.id,revision:this.automation.revision,decision},'/automation');
          this.updateAutomation(result);
          this.decisionNotice=decision==='approve'?'已加入执行队列，发送前会再次核实。':'已跳过这条建议。';
        } catch(error) { this.decisionNotice=error.message; }
        finally { this.decisionPending=false; }
      },
      async openAutomationLogs() {
        this.chooseView('automation');
        await this.$nextTick();
        this.$refs.automationPage?.showHistory();
      },
      updateAutomation(info) {
        this.automationRequest++;
        this.automation = info;
        this.automationError = '';
      },
      async loadAutomation() {
        if (!this.connected || document.hidden) return;
        this.lastPlanCheck = Date.now();
        const request = ++this.automationRequest;
        try {
          const info = await window.JobTrailProfileRequest(null,'/automation');
          if (this.automationRequest !== request) return;
          this.updateAutomation(info);
        } catch {
          if (this.automationRequest === request) this.automationError = '无法读取自动求职计划，请重新打开本地看板。';
        }
      },
      pollDashboard(event) {
        if (!this.connected || document.hidden) return;
        if (this.view==='automation') return this.loadAutomation();
        if (this.saving || this.$refs?.interviews?.saving || this.$refs?.chats?.saving) return;
        return this.reloadDashboard(Boolean(event) || Date.now()-this.lastPlanCheck>=20000,true);
      },
      async syncOpenViews() {
        const revision = this.snapshot.dataRevision;
        if (!revision || (revision!=='legacy' && this.viewsRevision===revision)) return;
        const panels = ['profile','resume','chats','map'].map(key=>this.$refs?.[key]).filter(Boolean);
        const done = await Promise.all(panels.map(panel=>panel.syncSaved?.()));
        if (!done.includes(false)) this.viewsRevision=revision;
      },
      async reloadDashboard(includeAutomation = true, conditional = false) {
        if (!this.connected) return;
        if (this.checking) {
          if (!conditional) this.refreshRequested=true;
          return;
        }
        this.checking = true;
        this.refreshing = !conditional;
        if (includeAutomation) this.loadAutomation();
        const before = this.snapshot;
        try {
          const expired = before.refreshAt && Date.now()>=Date.parse(before.refreshAt);
          const query = conditional && !expired && before.dataRevision
            ? '?since='+encodeURIComponent(before.dataRevision)+'&day='+encodeURIComponent(before.summary.day) : '';
          const response = await fetch('./api/dashboard'+query,{cache:'no-store',
            signal:typeof AbortSignal!=='undefined' && AbortSignal.timeout ? AbortSignal.timeout(15000) : undefined});
          if (!response.ok) throw new Error();
          const snapshot = response.status===204 ? null : await response.json();
          // A save can complete while the GET is in flight. Never roll it back
          // in memory or replace a pending edit with a background response.
          if (!this.connected || before!==this.snapshot || this.saving) return;
          if (snapshot) {
            if (!includeAutomation && snapshot.dataRevision!==before.dataRevision) this.loadAutomation();
            const detail = this.detailItem;
            if (detail && this.$refs?.detailDialog?.open) {
              const current = this.detailMode==='records' ? snapshot.records.find(r=>r.key===detail.key)
                : snapshot.events.find(e=>e.id===detail.id && e.platform===detail.platform);
              if (!current) this.$refs.detailDialog.close();
              this.detailItem=current ?? null;
            }
            this.snapshot = snapshot;
          }
          await this.syncOpenViews();
          this.loadError = '';
        } catch {
          this.loadError = '本地数据暂时无法刷新，已保留当前内容，稍后自动重试。';
        } finally {
          this.refreshing = this.checking = false;
          if (this.refreshRequested) {
            this.refreshRequested=false;
            this.reloadDashboard();
          }
        }
      },
      rate(value) { return value == null ? '—' : (value * 100).toFixed(1) + '%'; },
      go(id){
        this.filters=filters();this.mode='records';this.fullList=false;this.page=0;
        this.chooseView(id);
        if(id==='records'||id==='interviews')this.$refs.interviews?.clear();
      },
      openTask(key,row){
        if(key==='matches')return this.openListing(row);
        if(['reply','followup','clarify'].includes(key))return this.openRecord(row);
        this.openInterviews(row);
      },
      allTasks(group){
        if(group.key==='matches')return this.chooseView('jobs','ready');
        if(['reply','followup'].includes(group.key))return this.showWork(group.key);
        this.expandedTasks[group.key]=!this.expandedTasks[group.key];
      },
      taskHint(key,row){
        if(key==='matches')return [row.city,row.salary,this.matches[row.match]].filter(Boolean).join('　');
        if(key==='reply')return [row.recruiter||'HR', this.platforms[row.platform],this.pretty(row.lastInboundAt)].join('　');
        if(key==='clarify')return row.stageProof || '核对原会话';
        if(key==='followup')return '上次发信 '+this.pretty(row.sentAt);
          if(key==='upcoming')return [row.date,row.time||'时间待定',row.mode].filter(Boolean).join('　');
        if(key==='today')return [row.time||'时间待定','第 '+row.rounds.length+' 轮',row.mode].filter(Boolean).join('　');
        if(key==='offer')return '已收到 Offer，等待决定';
        if(row.status==='passed')return '本轮已通过，确认下一步';
        if(row.status==='needs_review')return '补录面试结果';
        return row.date?'面试时间已过，补记结果':'待确认面试时间';
      },
      async openInterviews(row,chatKey){
        this.go('interviews');
        await this.$nextTick();
        await this.$refs.interviews.browse(row,chatKey);
      },
      async openRecord(row){
        const meeting=this.snapshot.interviews.find(m=>m.recordKeys?.includes(row.key));
        if(meeting)return this.openInterviews(meeting,row.needsReply && row.chatKey);
        this.go('records');
        await this.$nextTick();
        this.$refs.interviews.browse(row);
      },
      editFromDetail(){
        const record=this.detailRecord;
        this.$refs.detailDialog.close();
        this.$refs.interviews.editRecord(record);
      },
      async openListing(job){
        const row=this.snapshot.records.find(item=>item.key===job.recordKey);
        if(row)return this.openRecord(row);
        this.chooseView('catalog','all');
        await this.$nextTick();
        this.$refs.jobs.query=job.company||job.title||'';
        this.$refs.jobs.platform=job.platform;
      },
      async switchMap(){
        const map=this.view==='nearby';
        const source=map?this.$refs.map:this.$refs.jobs;
        const {query,platform,city,scope}=source;
        const listContext = map ? this.mapContext : {
          view:this.view, favoriteOnly:source.favoriteOnly, endReason:source.endReason, untracked:source.untracked,
          dateFrom: source.dateFrom, dateTo: source.dateTo, dateSource: source.dateSource,
          applicationFilter: source.applicationFilter, reviewCategory: source.reviewCategory, reviewDisposition: source.reviewDisposition, exclusionCategory: source.exclusionCategory, scope,
        };
        const mapScope = source.lifecycleView || listContext?.dateFrom || listContext?.dateTo || listContext?.applicationFilter
          || ['matched','review','excluded','already','unassessed'].includes(scope) ? 'all' : scope;
        const scoped = ['jobs','ended'].includes(listContext?.view);
        const listScope = map && (scoped || scope === 'all') && listContext?.scope ? listContext.scope : scope;
        this.chooseView(map ? listContext?.view || 'catalog' : 'nearby',map ? (listScope==='active'?'all':listScope) : mapScope);
        if (map) this.jobContext = { ...listContext, query, platform, city };
        else this.mapContext = listContext;
        await this.$nextTick();
        const dest=map?this.$refs.jobs:this.$refs.map;
        Object.assign(dest,{query,platform,city,scope:map ? (listScope==='active'?'all':listScope) : mapScope});
      },
      async register(job){
        this.registration={job,date:this.snapshot.summary?.day||'',account:'',error:''};
        await this.$nextTick();this.$refs.registration.showModal();
      },
      async saveRegistration(){
        if(this.saving)return;
        const {job,date,account}=this.registration;
        this.saving=true;
        try{
          const res=await fetch('./api/listing',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({action:'applied',platform:job.platform,id:job.id,company:job.company,date,account})});
          const snapshot=await res.json();
          if(!res.ok)throw new Error(snapshot.error);
          this.snapshot=snapshot;
          this.$refs.registration.close();
          const row=snapshot.records.find(r=>r.listingId===job.id&&r.platform===job.platform);
          if(row)await this.openRecord(row);
        }catch(error){this.registration.error=error.message;}
        finally{this.saving=false;}
      },
      showWork(stage = '', kind = '', platform = '') {
        const selecting = this.fullList;
        this.fullList=true;
        const flag = Object.hasOwn(flags, stage) ? stage : '';
        if (selecting && this.view === 'records' && this.mode === 'records') {
          const field = flag ? 'flag' : 'stage';
          this.filters[field] = this.filters[field] === stage ? '' : stage;
        } else {
          const includeArchive = !stage && (kind || platform) && (this.snapshot.summary?.unanswered || this.snapshot.records.some(r=>r.currentStage==='archived'));
          this.filters = { ...filters(), stage: flag ? '' : includeArchive ? 'all' : stage, flag, kind, platform };
          this.moreFilters = false;
        }
        this.mode = 'records';
        this.page = 0;
        this.chooseView('records');
      },
      chooseFlag(flag) {
        this.filters.flag = this.filters.flag === flag ? '' : flag;
        this.page = 0;
      },
      async changeListing(job, action) {
        if (this.saving || !job) return;
        if (action === 'block' && !job.blocked && !window.confirm('以后跳过「' + job.company + '」的岗位？')) return;
        const { platform, id, company } = job;
        this.saving = true;
        this.recordNotice = '';
        this.listingNotice = '';
        try {
          const input = action === 'favorite' ? { favorite: !job.favoriteAt, compact:true } : { blocked: !job.blocked };
          const res = await fetch('./api/listing', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ platform, id, company, action, ...input }) });
          const snapshot = await res.json();
          if (!res.ok) throw new Error(snapshot.error);
          if (snapshot.favorite && action==='favorite') {
            const card=this.snapshot.workplaceJobs.find(item=>item.platform===platform && item.id===id && item.company===company);
            if (card) {
              card.favoriteAt=snapshot.favorite.favoriteAt;
              const favorites=this.snapshot.workplaceJobs.filter(item=>item.favoriteAt).length;
              this.snapshot={...this.snapshot,summary:{...this.snapshot.summary,favorites}};
            } else await this.reloadDashboard(false);
          } else this.snapshot = snapshot;
          this.listingNotice = action === 'favorite' ? (input.favorite ? '已加入我的收藏。' : '已取消收藏。')
            : (input.blocked ? '已设为不再推荐。' : '已恢复推荐。');
        } catch (error) { this.listingNotice = error.message || '未能保存，请稍后重试。'; }
        finally { this.saving = false; }
      },
      async changeRecord(changes) {
        const item = this.detailRecord;
        this.saving = true;
        this.listingNotice = '';
        this.recordNotice = '';
        try {
          const res = await fetch('./api/record', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ key: item.key, company: item.company, ...changes }) });
          const snapshot = await res.json();
          if (!res.ok) throw new Error(snapshot.error);
          this.snapshot = snapshot;
          this.detailItem = this.detailMode === 'records' ? snapshot.records.find(row => row.key === item.key)
            : snapshot.events.find(row => row.id === this.detailItem.id);
          this.recordNotice = '已保存到本地，后续求职会沿用。';
        } catch (error) { this.recordNotice = error.message || '未能保存，请稍后重试。'; }
        finally { this.saving = false; }
      },
      async chatUpdated(snapshot,key) {
        this.snapshot=snapshot;
        const row=key && snapshot.records.find(r=>r.chatKey===key);
        if(row)await this.openRecord(row);
      },
      interviewSaved(snapshot) {
        const current = this.$refs.detailDialog.open ? this.detailRecord : null;
        this.snapshot = snapshot;
        if (current && this.detailMode === 'records') this.detailItem = snapshot.records.find(row => row.key === current.key);
        if (current) this.recordNotice = '面试进展已保存。';
      },
      showArchive() {
        this.mode = 'records';
        this.filters = { ...filters(), stage: 'unanswered' };
        this.page = 0;
      },
      number(value) { return number.format(value); },
      pretty(value) { return value ? wall.format(new Date(value)) : '日期未记录'; },
      formatDate(date, time) { return time ? this.pretty(time) : date ?? '日期未记录'; },
      eventKind(row) { return row.followup ? '发消息，跟进' : actions[row.kind] ?? row.kind; },
      contact(row) { return recordActions[actionGroup(row)]; },
      recordFlag(row) {
        if (this.filters.flag && marked(row, this.filters.flag)) return this.filters.flag;
        return ['reply','read','followup','closed','blocked','stopped'].find(flag => marked(row,flag));
      },
      recordFlags(row) { return Object.keys(flags).filter(flag => marked(row, flag)).map(flag => flags[flag]); },
      actionDetails(row) {
        return [row.applied && '正式投递', row.resumeSent && '会话发简历', row.contacted && '主动开聊'].filter(Boolean).join(' / ') || '暂无动作记录';
      },
      dates(row) { return this.mode === 'records' ? [row.lastDay,row.lastAt] : [row.date,row.at]; },
      when(row) { return this.formatDate(...this.dates(row)); },
      togglePlatform(id) { this.filters.platform = this.filters.platform === id ? '' : id; this.page = 0; },
      changePage(amount) { this.page = Math.max(0, Math.min(this.page + amount, this.pages - 1)); },
      chooseMode(mode) {
        if (mode === this.mode && this.filters.stage !== 'unanswered') return;
        this.mode = mode;
        this.moreFilters = false;
        Object.assign(this.filters, { kind: '', stage: '', flag: '', result: '', order: 'recent' });
        this.page = 0;
      },
      showPending() { this.chooseView('records'); this.moreFilters = false; this.mode = 'events'; this.filters = { ...filters(), result: 'pending' }; this.page = 0; },
      clearFilters() { this.moreFilters = false; this.filters = filters(); this.page = 0; },
      async showDetail(row, mode = this.mode) {
        this.recordNotice = '';
        this.listingNotice = '';
        this.detailItem = row;
        this.detailMode = mode;
        await this.$nextTick();
        this.$refs.detailDialog.showModal();
      },
    },
  }).component('resume-editor',window.JobTrailResume).component('nearby-panel', window.JobTrailNearby).component('profile-panel', window.JobTrailProfile)
    .component('interview-panel', window.JobTrailInterviews)
    .component('automation-panel', window.JobTrailAutomation)
    .component('activity-panel', window.JobTrailActivity)
    .component('chat-panel', window.JobTrailChats)
    .component('job-list', window.JobTrailSelection).mount('#app');
})();

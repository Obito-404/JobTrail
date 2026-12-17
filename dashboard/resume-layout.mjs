import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { ResumePdfError } from './resume-pdf.mjs';

const width=595.28, height=841.89, margin=39, bottom=height-46;
const accents={blue:'#214f9b', ink:'#233042', green:'#116956'};
const spacing={compact:1.28, normal:1.51, loose:1.72};
const section=/^(?:个人信息|基本信息|个人简介|个人总结|自我介绍|自我评价|个人优势|求职意向|职业概述|工作经历|工作履历|工作经验|实习经历|项目经历|项目经验|项目成果|个人项目|代表项目|核心技术|专业技能|职业技能|技能特长|技术栈|技能清单|教育经历|教育背景|资格证书|荣誉奖项|语言能力|培训经历|获奖经历|校园经历|补充信息|其他信息|Summary|Experience|Work Experience|Education|Projects|Skills|Certifications)$/i;
const contact=/(?:电话|手机|邮箱|邮件|微信|地址|GitHub|LinkedIn|@|https?:\/\/|\d{11})/i;
const period=/((?:19|20)\d{2}[./年-]\d{1,2}月?\s*(?:-|–|—|~|至)\s*(?:(?:19|20)\d{2}[./年-]\d{1,2}月?|至今|现在|今))$/;
const pageNumber=/^\d{1,3}\s*\/\s*\d{1,3}$/;
const fontsDir=join(process.env.WINDIR || 'C:\\Windows','Fonts');
// Bundled WOFF files are the simplified Chinese subsets from @fontsource/noto-sans-sc 5.3.2 (OFL).
const bundled=weight=>fileURLToPath(new URL('./assets/noto-sans-sc/'+weight+'.woff',import.meta.url));
const fonts=[
  ['DengXian', join(fontsDir,'Deng.ttf'), join(fontsDir,'Dengb.ttf')],
  ['Microsoft YaHei', join(fontsDir,'msyh.ttc'), join(fontsDir,'msyhbd.ttc'),'MicrosoftYaHei','MicrosoftYaHei-Bold'],
  ['JobTrail Noto',bundled(400),bundled(700)],
  ['Noto Sans CJK SC','/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc','/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc','NotoSansCJKsc-Regular','NotoSansCJKsc-Bold'],
  ['PingFang SC','/System/Library/Fonts/PingFang.ttc','/System/Library/Fonts/PingFang.ttc','PingFangSC-Regular','PingFangSC-Semibold'],
];

function documentForResume() {
  const installed=fonts.find(([,regular,bold])=>existsSync(regular) && existsSync(bold));
  if(!installed)throw new ResumePdfError('未找到可嵌入的中文字体。请安装等线、微软雅黑或 Noto Sans CJK SC。');
  const [family,regular,bold,normalFace,boldFace]=installed;
  const doc=new PDFDocument({autoFirstPage:false,margin:0,size:'A4',info:{Title:'简历',Creator:'JobTrail'}});
  doc.registerFont('regular',regular,normalFace);
  doc.registerFont('bold',bold,boldFace);
  return {doc,family};
}

// PDF imports often contain a newline at every right edge of a text column.
// Only the presentation is cleaned. Never rewrite the editable source.
function paragraphs(content,clean) {
  const lines=content.replace(/\r\n?/g,'\n').split('\n');
  const result=[];
  let name='',role='',top=true,blank=false,afterNumber=false,skills=false;
  for(const [index,raw] of lines.entries()){
    let line=raw.trim();
    if(!line){blank=true;continue;}
    if(clean && pageNumber.test(line)){afterNumber=true;continue;}
    if(clean && afterNumber && name){
      const header=[name,role].filter(Boolean).join(' ');
      if(line===header){afterNumber=false;continue;}
      if(line.startsWith(header+' ') && /[（(]续[）)]$/.test(line))line='## '+line.slice(header.length).trim();
    }
    afterNumber=false;
    const prefix=line.match(/^(#{1,6}|[-*+•●▪])\s+(.+)$/);
    const text=prefix?prefix[2]:line;
    const isContact=top && contact.test(text);
    let kind='body';
    if(line==='---')kind='break';
    else if(prefix)kind=prefix[1].startsWith('#')?(prefix[1]==='#' && !result.length?'title':prefix[1].length<=2?'section':'sub'):'bullet';
    else if(section.test(text.replace(/^【|[】：:]$/g,'')))kind='section';
    else if(!result.length && !isContact && text.length<=32)kind='title';
    else if(isContact)kind='contact';
    else if(top && result.length===1 && name && text.length<=32)kind='role';
    else if(period.test(text) && text.length<95)kind='sub';
    if(kind==='title')name=text;
    if(kind==='role')role=text;
    if(kind==='section')skills=/技术|技能|工具|Skills/i.test(text);
    if(['section','sub','bullet','break'].includes(kind))top=false;
    const last=result.at(-1);
    const next=lines[index+1]?.trim()||'';
    const shortLabel=clean && kind==='body' && text.length<=18 && !/[。！？，、；：,.!?;:]/.test(text);
    if(shortLabel && skills && text.length<=12 && /[、，,]/.test(next))kind='tag';
    else if(shortLabel && !skills && !top && next.length>=14 &&
       (!last || last.kind==='section' || (last.kind==='sub' && last.text.length<=18) ||
         /[。！？.!?]$/.test(last.text) || blank))kind='sub';
    if(clean && kind==='body' && last?.kind==='body' && !blank &&
       last.lastLength>=14 && !/[。！？.!?;；：:]$/.test(last.text) &&
       !/^(?:[（(]?\d{1,2}[.)、）]|[•●▪])/.test(text) &&
       (!/^[\p{L}\d\s/+-]{1,18}$/u.test(last.text) || /[，、]/.test(last.text))){
      last.text+=(/[a-z0-9]$/i.test(last.text) && /^[a-z0-9]/i.test(text)?' ':'')+text;
      last.lastLength=text.length;
      last.end=index;
    }else{
      result.push({kind,text,index,end:index,blank,lastLength:text.length});
    }
    blank=false;
  }
  if(!clean)return result;
  const blocks=[];
  for(const row of result){
    const prior=blocks.at(-1);
    if(prior?.kind==='tag' && row.kind==='body'){
      prior.text='**'+prior.text+'**　'+row.text;
      prior.end=row.end;
      prior.kind='body';
    }else if(row.kind==='sub' && row.text.match(period)?.index===0 &&
      (prior?.kind==='body' || (prior?.kind==='sub' && !period.test(prior.text)))){
      prior.text+='　'+row.text;
      prior.end=row.end;
      prior.kind='sub';
    }else blocks.push(row);
  }
  return blocks;
}

function style(kind,base,accent,ratio){
  let size=base, bold=false, color='#253145', gap=3;
  switch(kind){
    case 'title': size=base+12; bold=true; color='#172840'; break;
    case 'role': size=base+2; bold=true; color=accent; gap=1; break;
    case 'contact': size=base-0.8; color='#4a5b70'; gap=1; break;
    case 'section': size=base+3; bold=true; color=accent; gap=9; break;
    case 'sub': size=base+0.8; bold=true; color='#172840'; gap=6; break;
  }
  return {size,bold,color,gap:gap*ratio/1.5,leading:size*(kind==='title'?1.22:ratio)};
}

function wrap(text,styles,max,measure){
  const lines=[];
  let parts=[],used=0;
  const flush=()=>{if(parts.length)lines.push(parts);parts=[];used=0;};
  function add(token,bold){
    if(token.length>160){
      for(const c of token)add(c,bold);
      return;
    }
    const w=measure(token,styles.size,bold);
    if(w>max && [...token].length>1){
      for(const c of token)add(c,bold);
      return;
    }
    if(used+w>max)flush();
    if(!used && !token.trim())return;
    let part=parts.at(-1);
    if(!part || part.bold!==bold){
      part={text:'',bold,offset:used,width:0};
      parts.push(part);
    }
    part.text+=token;
    part.width+=w;
    used+=w;
  }
  for(const m of text.matchAll(/\*\*([^*]+)\*\*|([^*]+|\*)/gu)){
    const bold=styles.bold || !!m[1];
    const tokens=(m[1]||m[2]).match(/[a-zA-Z0-9_]+(?:[.+-][a-zA-Z0-9_]+)*|[^\n]/gu);
    for(let i=0;i<tokens.length;i++){
      let token=tokens[i];
      if(/^[（(【《“]$/u.test(token) && tokens[i+1])token+=tokens[++i];
      while(tokens[i+1] && /^[，。！？；：、,.;：:!?)）】》”]$/u.test(tokens[i+1]))token+=tokens[++i];
      add(token,bold);
    }
  }
  flush();
  return lines;
}

// The preview and the PDF use the same point coordinates, line breaks, font
// metrics and page boundaries. The client can submit text, never drawing commands.
export function layoutResume(input){
  const {content,theme='blue',density='normal',size=10.5,clean=false}=input;
  if(typeof content!=='string' || !content.trim() || content.length>60000 || content.includes('\0'))
    throw new ResumePdfError('请填写简历正文，最多 6 万个字符。');
  if(typeof theme!=='string'||typeof density!=='string'||!Object.hasOwn(accents,theme)||!Object.hasOwn(spacing,density)||![9.5,10,10.5,11,12].includes(size)||typeof clean!=='boolean')
    throw new ResumePdfError('请核对字号、行距和配色。');
  const {doc,family}=documentForResume();
  const pages=[], accent=accents[theme], ratio=spacing[density];
  let page, y, nextPage=false;
  const widths=new Map();
  function measure(text,pt,bold){
    const key=Number(bold)+text;
    if(!widths.has(key))widths.set(key,doc.font(bold?'bold':'regular').fontSize(1).widthOfString(text));
    return widths.get(key)*pt;
  }
  function newPage(){
    if(pages.length>=30)throw new ResumePdfError('排版超过 30 页，请精简正文或减少手动分页。');
    page={runs:[],rules:[{x:margin,y:26,w:width-2*margin,h:2.1,color:accent}]};
    pages.push(page);
    y=39;
    nextPage=false;
  }
  const blocks=paragraphs(content,clean);
  newPage();
  for(const [i,block] of blocks.entries()){
    const {kind,text,index,end}=block;
    if(kind==='break'){nextPage=!!page.runs.length;continue;}
    const s=style(kind,size,accent,ratio);
    const indent=kind==='bullet'?13:0;
    const max=width-margin*2-indent-1;
    const date=kind==='sub' && text.match(period);
    const label=date && text.slice(0,date.index).trimEnd();
    const dateWidth=date && measure(date[0],s.size,true);
    const alignDate=label && measure(label,s.size,true)+dateWidth+12<max;
    const lines=wrap(alignDate?label:text,s,max,measure);
    if(alignDate)lines.at(-1).push({text:date[0],bold:true,width:dateWidth,offset:max-dateWidth});
    const gap=s.gap+(block.blank?4:0);
    let keep=Math.min(lines.length,2)*s.leading;
    if(['section','title','sub'].includes(kind)){
      const following=style(blocks[i+1]?.kind,size,accent,ratio);
      keep=lines.length*s.leading+following.leading+following.gap;
      if(blocks[i+1]?.kind==='sub'||(kind==='section' && /^教育/.test(text)))keep+=size*ratio+8;
    }
    if(nextPage || (y+gap+keep>bottom && page.runs.length))newPage();
    if(page.runs.length)y+=gap;
    for(const [j,parts] of lines.entries()){
      if(y+s.leading>bottom || (j && j===lines.length-2 && y+2*s.leading>bottom))newPage();
      const baseline=y+s.size*1.01;
      if(!j && indent)page.rules.push({x:margin+2,y:baseline-5,w:3.6,h:3.6,color:accent});
      for(const part of parts){
        const x=margin+indent+part.offset;
        page.runs.push({text:part.text,x,y:baseline,size:s.size,color:s.color,bold:part.bold,index,end});
      }
      if(kind==='section' && j===lines.length-1){
        const start=margin+parts.at(-1).offset+parts.at(-1).width+12;
        if(start<width-margin-10)page.rules.push({x:start,y:baseline-s.size*0.36,w:width-margin-start,h:0.7,color:'#c7d3e0'});
      }
      y+=s.leading;
    }
  }
  if(!pages[0].runs.length)throw new ResumePdfError('没有可排版的文字，请检查正文。');
  if(pages.length>1)pages.forEach((p,i)=>{
    const text=(i+1)+' / '+pages.length;
    const x=width-margin-measure(text,9,false);
    p.runs.push({text,x,y:height-23,size:9,bold:false,color:'#62728a'});
    p.rules.push({x:margin,y:height-26,w:x-margin-10,h:0.6,color:'#d3dce7'});
  });
  doc.resume();
  doc.end();
  return {width,height,family,pages};
}

export async function exportResumePdf(input){
  const layout=layoutResume(input);
  const {doc}=documentForResume();
  const chunks=[];
  const finished=new Promise((resolve,reject)=>{
    doc.on('data',chunk=>chunks.push(chunk));
    doc.on('error',reject);
    doc.on('end',()=>resolve(Buffer.concat(chunks)));
  });
  for(const page of layout.pages){
    doc.addPage();
    for(const {x,y,w,h,color} of page.rules)doc.rect(x,y,w,h).fill(color);
    for(const line of page.runs){
      doc.font(line.bold?'bold':'regular').fontSize(line.size).fillColor(line.color)
        .text(line.text,line.x,line.y,{lineBreak:false,baseline:'alphabetic'});
    }
  }
  doc.end();
  return finished;
}

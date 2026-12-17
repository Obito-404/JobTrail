// Plain text stays usable by the job matcher. Presentation is stored separately,
// one entry per paragraph, without HTML, arbitrary CSS or document coordinates.
export class ResumePdfError extends Error {}

const section=/^(?:个人信息|基本信息|个人简介|个人总结|自我介绍|自我评价|个人优势|求职意向|职业概述|工作经历|工作履历|工作经验|实习经历|项目经历|项目经验|项目成果|个人项目|代表项目|核心技术|专业技能|职业技能|技能特长|技术栈|技能清单|教育经历|教育背景|资格证书|荣誉奖项|语言能力|培训经历|获奖经历|校园经历|补充信息|其他信息|Summary|Experience|Work Experience|Education|Projects|Skills|Certifications)$/i;
const contact=/(?:电话|手机|邮箱|邮件|微信|地址|GitHub|LinkedIn|@|https?:\/\/|\d{11})/i;
export const period=/((?:19|20)\d{2}[./年-]\d{1,2}月?\s*(?:-|–|—|~|至)\s*(?:(?:19|20)\d{2}[./年-]\d{1,2}月?|至今|现在|今))$/;
const pageNumber=/^\d{1,3}\s*\/\s*\d{1,3}$/;

// PDF imports often contain a newline at every right edge of a text column.
// Only the presentation is cleaned. Never rewrite the editable source.
function paragraphs(content,clean,fragment) {
  const lines=content.replace(/\r\n?/g,'\n').split('\n');
  const result=[];
  let name='',role='',top=!fragment,blank=false,afterNumber=false,skills=false;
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
    else if(!fragment && !result.length && !isContact && text.length<=32)kind='title';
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



export function validTypography({theme,density,size}){
  return ['blue','ink','green'].includes(theme) && ['compact','normal','loose'].includes(density)
    && [9.5,10,10.5,11,12].includes(size);
}

const kinds=['title','role','contact','section','sub','bullet','body'];
export function formattedBlocks(content,format){
  const lines=content.split('\n');
  if(!Array.isArray(format) || format.length!==lines.length || lines.length>1800 ||
     content.includes('\r') || content.includes('\0') || content.length>60000)
    throw new ResumePdfError('简历段落与正文不一致或内容过长，请检查后重试。');
  return lines.map((text,index)=>{
    const attrs=format[index];
    if(!attrs || !kinds.includes(attrs.kind) || Object.keys(attrs).some(key=>!['kind','blank','bold','pageBreak'].includes(key))
       || (attrs.blank!==undefined && typeof attrs.blank!=='boolean')
       || (attrs.pageBreak!==undefined && typeof attrs.pageBreak!=='boolean'))
      throw new ResumePdfError('简历段落样式无效，请检查后重试。');
    let last=0;
    if(attrs.bold!==undefined && (!Array.isArray(attrs.bold) || attrs.bold.some(range=>{
      if(!Array.isArray(range) || range.length!==2)return true;
      const [a,b]=range;
      if(!Number.isInteger(a)||!Number.isInteger(b)||a<last||a>=b||b>text.length)return true;
      last=b;
      return false;
    })))throw new ResumePdfError('加粗范围与简历正文不一致。');
    return {...attrs,text,index,end:index};
  });
}

// Only legacy text and imported files use syntax inference. In an edited
// document even a literal "**" or a job title shaped like a heading is text.
export function resumeBlocks({content,format,clean=false,fragment=false}){
  if(format!==undefined)return formattedBlocks(content,format);
  const blocks=[];
  let pageBreak=false;
  for(const row of paragraphs(content,clean,fragment)){
    if(row.kind==='break'){pageBreak=blocks.length>0;continue;}
    const bold=[];
    let text='',last=0;
    for(const m of row.text.matchAll(/\*\*([^*]+)\*\*/gu)){
      text+=row.text.slice(last,m.index);
      bold.push([text.length,text.length+m[1].length]);
      text+=m[1];last=m.index+m[0].length;
    }
    text+=row.text.slice(last);
    blocks.push({...row,text,bold,pageBreak,kind:row.kind==='tag'?'body':row.kind});
    pageBreak=false;
  }
  return blocks;
}

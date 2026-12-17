import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import { ResumePdfError, resumeBlocks, period, validTypography } from './resume-format.mjs';

const width=595.28, height=841.89, margin=39, bottom=height-46;
const accents={blue:'#214f9b', ink:'#233042', green:'#116956'};
const spacing={compact:1.28, normal:1.51, loose:1.72};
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

function wrap(text,ranges=[],styles,max,measure){
  const lines=[];
  let parts=[],used=0,position=0;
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
    if(!used)parts.start=position;
    position+=token.length;
    let part=parts.at(-1);
    if(!part || part.bold!==bold){
      part={text:'',bold,offset:used,width:0};
      parts.push(part);
    }
    part.text+=token;
    part.width+=w;
    used+=w;
  }
  function append(value,bold){
    if(!value)return;
    const tokens=value.match(/[a-zA-Z0-9_]+(?:[.+-][a-zA-Z0-9_]+)*|[^\n]/gu);
    for(let i=0;i<tokens.length;i++){
      let token=tokens[i];
      if(/^[（(【《“]$/u.test(token) && tokens[i+1])token+=tokens[++i];
      while(tokens[i+1] && /^[，。！？；：、,.;：:!?)）】》”]$/u.test(tokens[i+1]))token+=tokens[++i];
      add(token,bold);
    }
  }
  let at=0;
  for(const [a,b] of ranges){
    append(text.slice(at,a),styles.bold);
    append(text.slice(a,b),true);
    at=b;
  }
  append(text.slice(at),styles.bold);
  flush();
  if(!lines.length)lines.push([]);
  return lines;
}

// The editor and the PDF use the same point coordinates, line breaks, font
// metrics and page boundaries. The client can submit text, never drawing commands.
export function layoutResume(input){
  const {content,theme='blue',density='normal',size=10.5,clean=false}=input;
  if(typeof content!=='string' || !content.trim() || content.length>60000 || content.includes('\0'))
    throw new ResumePdfError('请填写简历正文，最多 6 万个字符。');
  if(!validTypography({theme,density,size}) || typeof clean!=='boolean')
    throw new ResumePdfError('请核对字号、行距和配色。');
  const blocks=resumeBlocks({content,format:input.format,clean});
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
  const flow=[];
  // Gaps and soft wraps are editor decorations only. A page boundary
  // never inserts a newline into the saved content.
  const pageGap=18;
  const absolute=()=>y+(pages.length-1)*(height+pageGap);
  let previous=39;
  newPage();
  for(const [i,block] of blocks.entries()){
    const {kind,text,index,end}=block;
    if(block.pageBreak && page.runs.length)nextPage=true;
    const s=style(kind,size,accent,ratio);
    const indent=kind==='bullet'?13:0;
    const max=width-margin*2-indent-1;
    const date=kind==='sub' && text.match(period);
    const label=date && text.slice(0,date.index).trimEnd();
    const dateWidth=date && measure(date[0],s.size,true);
    const alignDate=label && measure(label,s.size,true)+dateWidth+12<max &&
      measure(text.slice(0,date.index),s.size,true)+dateWidth<max;
    const lines=wrap(alignDate?label:text,s.bold?[]:block.bold,s,max,measure);
    if(alignDate)lines.at(-1).push({text:date[0],bold:true,width:dateWidth,offset:max-dateWidth});
    const gap=s.gap+(block.blank?4:0);
    let keep=Math.min(lines.length,2)*s.leading;
    if(['section','title','sub'].includes(kind)){
      const following=style(blocks[i+1]?.kind,size,accent,ratio);
      keep=lines.length*s.leading+following.leading+following.gap;
      if(blocks[i+1]?.kind==='sub'||(kind==='section' && /^教育/.test(text)))keep+=size*ratio+8;
    }
    if(nextPage || (y+gap+keep>bottom && page.runs.length))newPage();
    if(page.runs.length || y>39)y+=gap;
    const row={before:absolute()-previous,size:s.size,leading:s.leading,color:s.color,breaks:[]};
    if(alignDate)row.date={at:date.index,space:Math.max(0,max-dateWidth-measure(text.slice(0,date.index),s.size,true))};
    flow.push(row);
    for(const [j,parts] of lines.entries()){
      if(y+s.leading>bottom || (j && j===lines.length-2 && y+2*s.leading>bottom))newPage();
      if(j)row.breaks.push({at:parts.start,gap:absolute()-previous});
      const baseline=y+s.size*1.01;
      if(!j && indent)page.rules.push({x:margin+2,y:baseline-5,w:3.6,h:3.6,color:accent});
      for(const part of parts){
        const x=margin+indent+part.offset;
        page.runs.push({text:part.text,x,y:baseline,size:s.size,color:s.color,bold:part.bold,index,end});
      }
      if(kind==='section' && j===lines.length-1 && parts.length){
        const start=margin+parts.at(-1).offset+parts.at(-1).width+12;
        row.rule=start-margin;
        if(start<width-margin-10)page.rules.push({x:start,y:baseline-s.size*0.36,w:width-margin-start,h:0.7,color:'#c7d3e0'});
      }
      y+=s.leading;
      previous=absolute();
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
  return {width,height,margin,pageGap,family,pages,flow,accent};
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

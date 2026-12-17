import { Schema, Slice } from 'prosemirror-model';
import { EditorState, Plugin, PluginKey, TextSelection } from 'prosemirror-state';
import { Decoration, DecorationSet, EditorView } from 'prosemirror-view';
import { baseKeymap, splitBlockAs, toggleMark } from 'prosemirror-commands';
import { history, undo, redo, undoDepth, redoDepth, closeHistory } from 'prosemirror-history';
import { keymap } from 'prosemirror-keymap';
import { resumeBlocks } from './resume-format.mjs';

const schema=new Schema({
  nodes:{
    doc:{content:'paragraph+'},
    paragraph:{
      content:'text*',
      attrs:{kind:{default:'body'},blank:{default:false},pageBreak:{default:false}},
      toDOM:node=>['p',{'data-kind':node.attrs.kind,'data-break':node.attrs.pageBreak?'true':null},0],
      parseDOM:[{tag:'p'}],
    },
    text:{inline:true},
  },
  marks:{strong:{toDOM:()=>['strong',0],parseDOM:[{tag:'strong'},{tag:'b'}]}},
});
const paragraph=(attrs,text='')=>schema.node('paragraph',attrs,text?schema.text(text):null);
const strong=schema.marks.strong;

export function documentFrom(source){
  const blocks=resumeBlocks(source);
  const children=blocks.map(({kind,text,blank=false,bold=[],pageBreak=false})=>{
    const runs=[];
    let cursor=0;
    for(const [a,b] of bold){
      if(a>cursor)runs.push(schema.text(text.slice(cursor,a)));
      runs.push(schema.text(text.slice(a,b),[strong.create()]));
      cursor=b;
    }
    if(cursor<text.length)runs.push(schema.text(text.slice(cursor)));
    return schema.node('paragraph',{kind,blank,pageBreak},runs);
  });
  return schema.node('doc',null,children.length?children:[paragraph({kind:'title'})]);
}

export function documentData(doc){
  const lines=[],format=[],sections=[];
  doc.forEach((node,offset,index)=>{
    const {kind,blank,pageBreak}=node.attrs;
    const text=node.textContent;
    const attrs={kind};
    if(blank)attrs.blank=true;
    if(pageBreak)attrs.pageBreak=true;
    node.forEach((run,from)=>{
      if(strong.isInSet(run.marks))(attrs.bold??=[]).push([from,from+run.nodeSize]);
    });
    if(kind==='section')sections.push({title:text || '未命名章节',offset,index});
    lines.push(text);
    format.push(attrs);
  });
  return {content:lines.join('\n'),format,sections};
}

export function setKind(kind){
  return (state,dispatch)=>{
    const {from,to}=state.selection,tr=state.tr;
    state.doc.nodesBetween(from,to,(node,pos)=>{
      if(node.isTextblock)tr.setNodeMarkup(pos,null,{...node.attrs,kind});
      return false;
    });
    if(tr.docChanged)dispatch?.(closeHistory(tr));
    return tr.docChanged;
  };
}

export function pageBreak(state,dispatch){
  const {$from,empty}=state.selection;
  if(!$from.depth)return false;
  const node=$from.parent, tr=closeHistory(state.tr);
  if(empty && $from.parentOffset>0 && !node.attrs.pageBreak){
    tr.split($from.pos,1,[{type:node.type,attrs:{kind:$from.parentOffset===node.content.size?'body':node.attrs.kind,pageBreak:true}}]);
  }else{
    if(!$from.index(0) && !node.attrs.pageBreak)return false;
    tr.setNodeMarkup($from.before(),null,{...node.attrs,pageBreak:!node.attrs.pageBreak});
  }
  dispatch?.(tr.scrollIntoView());
  return true;
}

function resetLine(state,dispatch,enter=false){
  const {$from,empty}=state.selection;
  if(!empty || !$from.depth || $from.parentOffset!==0)return false;
  const {kind,pageBreak:before}=$from.parent.attrs;
  if(enter && (kind!=='bullet' || $from.parent.content.size))return false;
  if(!enter && before)return pageBreak(state,dispatch);
  if(kind==='bullet')return setKind('body')(state,dispatch);
  return false;
}

const nextLine=splitBlockAs((node,end)=>{
  const current=node.attrs.kind;
  const kind=end?({title:'role',role:'contact',bullet:'bullet'}[current]||'body'):current;
  return {type:node.type,attrs:{kind}};
});
const bold=toggleMark(strong);
const bullet=(state,dispatch)=>setKind(state.selection.$from.parent.attrs.kind==='bullet'?'body':'bullet')(state,dispatch);

export function insertSection(title){
  return (state,dispatch)=>{
    const {doc}=state,tr=closeHistory(state.tr);
    const heading=paragraph({kind:'section'},title);
    const end=doc.content.size;
    tr.insert(end,[heading,paragraph({kind:'body'})]);
    tr.setSelection(title==='自定义章节'
      ? TextSelection.create(tr.doc,end+1,end+1+title.length)
      : TextSelection.create(tr.doc,end+heading.nodeSize+1));
    dispatch?.(tr.scrollIntoView());
    return true;
  };
}

// Print geometry is decoration, never model content. A selection, paste or
// undo can cross any number of sheets without copying a soft return or footer.
const pageKey=new PluginKey('resumePages');
function pageDecorations(doc,flow){
  const all=[];
  doc.forEach((node,offset,i)=>{
    const row=flow[i];
    if(!row)return;
    const style='margin-top:'+row.before+'pt;font-size:'+row.size+'pt;line-height:'+row.leading+'pt;color:'+row.color+';'+
      (row.rule?'--line-start:'+row.rule+'pt;':'');
    all.push(Decoration.node(offset,offset+node.nodeSize,{style,class:'cv-typeset'}));
    const start=offset+1;
    for(const {at,gap} of row.breaks){
      if(at<=0 || at>=node.content.size)continue;
      all.push(Decoration.widget(start+at,()=>{
        const span=document.createElement('span');
        span.className='cv-wrap';
        span.ariaHidden='true';
        span.style.height=Math.max(0,gap)+'pt';
        return span;
      },{side:-1,key:'wrap-'+gap,ignoreSelection:true}));
    }
    if(row.date && row.date.at<node.content.size){
      all.push(Decoration.inline(start+row.date.at,start+node.content.size,
        {class:'cv-date',style:'padding-left:'+row.date.space+'pt'}));
    }
  });
  return DecorationSet.create(doc,all);
}

const pages=new Plugin({
  key:pageKey,
  appendTransaction(transactions,previous,state){
    const {doc}=state;
    if(previous.doc.childCount>1 && doc.childCount===1 && !doc.firstChild.content.size &&
      doc.firstChild.attrs.kind==='body' && transactions.some(tx=>tx.docChanged))
      return state.tr.setNodeMarkup(0,null,{kind:'title'});
    return null;
  },
  state:{
    init:()=>DecorationSet.empty,
    apply(tr,old){
      const flow=tr.getMeta(pageKey);
      if(flow)return pageDecorations(tr.doc,flow);
      return tr.docChanged?old.map(tr.mapping,tr.doc):old;
    },
  },
  props:{decorations:state=>pageKey.getState(state)},
});

export function editorState(doc){
  return EditorState.create({
    doc,
    plugins:[
      history(),pages,
      keymap({
        'Mod-b':bold,'Mod-z':undo,'Mod-y':redo,'Shift-Mod-z':redo,'Mod-Enter':pageBreak,
        'Shift-Mod-8':bullet,Backspace:(s,d)=>resetLine(s,d),
        Enter:(s,d)=>resetLine(s,d,true)||nextLine(s,d),'Shift-Enter':nextLine,
      }),
      keymap(baseKeymap),
    ],
  });
}

export function mountDocument(host,source,{onDocument,onSelection}){
  let original=documentFrom(source);
  let pending=null;
  let view;

  function notify(changed){
    const state=view.state;
    const {doc,selection:{$from,from,to,empty}}=state;
    const attrs=($from.depth?$from.parent:doc.firstChild).attrs;
    if(changed)onDocument(documentData(doc),doc.eq(original));
    onSelection({
      index:$from.index(0),kind:attrs.kind,pageBreak:attrs.pageBreak,
      bold:empty?!!strong.isInSet(state.storedMarks||$from.marks()):doc.rangeHasMark(from,to,strong),
      undo:!!undoDepth(state),redo:!!redoDepth(state),
    });
  }

  function paint(flow,scroll=false){
    if(view.composing){pending={doc:view.state.doc,flow,scroll};return;}
    const tr=view.state.tr.setMeta(pageKey,flow).setMeta('addToHistory',false);
    if(scroll && view.hasFocus())tr.scrollIntoView();
    view.dispatch(tr);
  }

  view=new EditorView(host,{
    state:editorState(original),
    attributes:{class:'cv-document',role:'textbox','aria-multiline':'true','aria-label':'在线编辑简历',spellcheck:'false',autocapitalize:'off'},
    scrollMargin:{top:160,right:20,bottom:65,left:20},
    scrollThreshold:{top:140,right:0,bottom:32,left:0},
    dispatchTransaction(tr){
      view.updateState(view.state.apply(tr));
      if(!tr.getMeta(pageKey))notify(tr.docChanged);
    },
    handleDOMEvents:{
      compositionend(){
        queueMicrotask(()=>{
          if(pending && !view.isDestroyed && pending.doc===view.state.doc)paint(pending.flow,pending.scroll);
          pending=null;
        });
      },
    },
    handlePaste(editor,event){
      const text=event.clipboardData?.getData('text/plain')?.replace(/\r\n?/g,'\n');
      if(!text)return false;
      const {doc,selection,tr}=editor.state;
      if(!text.includes('\n')){
        editor.dispatch(tr.insertText(text).scrollIntoView());
      }else if(!doc.textContent || selection.to-selection.from>=doc.content.size-2){
        replace({content:text,clean:false});
      }else{
        const slice=documentFrom({content:text,fragment:true}).content;
        if(slice.size)editor.dispatch(tr.replaceSelection(new Slice(slice,1,1)).scrollIntoView());
      }
      return true;
    },
  });
  notify(true);
  function replace(value){
    const doc=documentFrom(value);
    const tr=closeHistory(view.state.tr).replaceWith(0,view.state.doc.content.size,doc.content);
    view.dispatch(tr.setSelection(TextSelection.atStart(tr.doc)).scrollIntoView());
  }
  return {
    paint,replace,
    destroy:()=>view.destroy(),
    focus:()=>view.focus(),
    setEditable:enabled=>view.setProps({editable:()=>enabled}),
    saved(){original=view.state.doc;},
    command(name,value){
      const command={undo,redo,bold,bullet,pageBreak,kind:setKind(value),section:insertSection(value)}[name];
      view.focus();
      command?.(view.state,view.dispatch);
    },
    jump(offset){
      const tr=view.state.tr;
      view.dispatch(tr.setSelection(TextSelection.create(tr.doc,offset+1)).scrollIntoView());
      view.focus();
      view.nodeDOM(offset)?.scrollIntoView({block:'center'});
    },
  };
}

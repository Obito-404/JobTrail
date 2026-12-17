(() => {
  'use strict';
  const request = window.JobTrailProfileRequest;
  const clone = data => JSON.parse(JSON.stringify(data));
  const different = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  const emptyResume = () => ({ id: null, label: '', content: '', facts: [] });
  const date = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium' });
  const versionDate = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium' });
  const headings = /^(?:个人信息|基本信息|个人简介|自我介绍|自我评价|个人优势|求职意向|工作经历|工作履历|工作经验|项目经历|项目经验|项目成果|专业技能|职业技能|技能特长|核心技术|技术栈|代表项目|个人项目|实习经历|个人总结|技能清单|教育经历|教育背景|资格证书|荣誉奖项|语言能力|培训经历|补充信息|其他信息)$/;
  const fields = ['label','content','facts'];
  function download(blob, name) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  const layoutKey='jobtrail.resume.printStyle.v1';
  function savedLayout(content){
    const style=defaultLayout(content);
    try{
      // Never store resume text, facts, the filename or an identifier here.
      const options=JSON.parse(localStorage.getItem(layoutKey));
      if(['blue','ink','green'].includes(options?.theme) && [9.5,10,10.5,11,12].includes(options.size)
        && ['compact','normal','loose'].includes(options.density)){
        const {theme,size,density}=options;
        return {...style,theme,size,density};
      }
    }catch{}
    return style;
  }
  function defaultLayout(content){
    const clean=/^\d{1,3}\s*\/\s*\d{1,3}\s*$/m.test(content);
    return {theme:'blue',size:clean?10:10.5,density:clean?'compact':'normal',clean};
  }

  const Page = {
    props:{page:Object,layout:Object,interactive:Boolean},emits:['locate'],
    template:`
      <svg v-if="page" class="cv-paper" :viewBox="'0 0 '+layout.width+' '+layout.height" xmlns="http://www.w3.org/2000/svg"
        :style="{fontFamily:layout.family+', Microsoft YaHei, sans-serif'}" role="img" aria-label="A4 简历预览">
        <rect v-for="(r,i) in page.rules" :key="'r'+i" :x="r.x" :y="r.y" :width="r.w" :height="r.h" :fill="r.color"/>
        <text v-for="(r,i) in page.runs" :key="i" :x="r.x" :y="r.y" :font-size="r.size" :fill="r.color"
          :font-weight="r.bold?700:400" xml:space="preserve" :class="{locatable:interactive && r.index!=null}"
          @click="interactive && r.index!=null && $emit('locate',r)">{{r.text}}</text>
      </svg>`,
  };

  window.JobTrailResume={
    props:{active:Boolean,connected:Boolean},
    emits:['saved','draft'],
    components:{'cv-page':Page},
    data(){
      return {
        source:null, resume:emptyResume(), pdfDraft:null, loading:false, saving:false, extracting:false,
        error:'', notice:'', conflicts:[], tab:'body', mobile:'edit', historyId:'', historical:null, historyError:'',historySeq:0,
        style:defaultLayout(''), layout:null, page:0, rendering:false, renderError:'', timer:null, sequence:0, exporting:false,
        past:[], future:[], lastChange:0, tools:false, layoutTools:false, zoom:100,
      };
    },
    computed:{
      resumeChanged() {
        if (!this.source) return false;
        const original = this.source.resume || emptyResume();
        return fields.some(k => different(this.resume[k], original[k]));
      },
      versionChanges() {
        const current = this.source?.resume;
        if (!this.historical || !current) return [];
        const names = { label:'名称', facts:'简历要点', content:'正文', attachment:'原件', fileOutdated:'附件状态' };
        return Object.keys(names).filter(key => different(current[key], this.historical[key])).map(key => names[key]);
      },
      resumeDate() { return this.resume.createdAt ? date.format(new Date(this.resume.createdAt)) : ''; },
      hasPdf() { return /\.pdf$/i.test(this.resume.attachment || ''); },
      canExtractPdf() { return !this.resume.content.trim() && this.hasPdf; },
      outdated() {
        const transcribed = this.pdfDraft && !this.pdfDraft.unreadablePages.length ? this.pdfDraft.content : null;
        const original = transcribed ?? this.source.resume?.content ?? '';
        return this.resume.fileOutdated || (this.resume.attachment && this.resume.content.trim() !== original);
      },
      busy(){return this.saving || this.loading || this.extracting;},
      sections(){
        const output=[];
        this.resume.content.split('\n').forEach((line,index)=>{
          const title=line.trim().replace(/^#{1,6}\s+|^【|[】：:]$/g,'');
          if(title && (headings.test(title)||/^#{1,6}\s+/.test(line)))output.push({title,index});
        });
        return output;
      },
      pdfInput(){return {content:this.resume.content,...this.style};},
      currentPage(){return this.layout?.pages[this.page];},
      count(){return this.layout?.pages.length || 0;},
      filename(){return (this.resume.label.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-').replace(/\.pdf$/i,'').slice(0,120) || '简历')+'.pdf';},
    },
    watch:{
      resumeChanged(value){this.$emit('draft',value);this.notice='';},
      pdfInput(){this.queueLayout();},
      active(value){if(!value){this.tools=false;this.layoutTools=false;}},
    },
    mounted(){
      window.addEventListener('beforeunload',this.guard);
      window.addEventListener('keydown',this.shortcut);
      if(this.connected)this.load();
    },
    beforeUnmount(){
      this.sequence++;this.historySeq++;clearTimeout(this.timer);
      window.removeEventListener('beforeunload',this.guard);
      window.removeEventListener('keydown',this.shortcut);
    },
    methods:{
      guard(e){if(this.resumeChanged){e.preventDefault();e.returnValue='';}},
      shortcut(e){
        if(!this.active || this.$el.querySelector('dialog[open]'))return;
        if(e.key==='Escape'){this.layoutTools=false;this.tools=false;}
        if(!e.ctrlKey && !e.metaKey)return;
        const key=e.key.toLowerCase();
        if(key==='s'){e.preventDefault();this.review();}
        if(e.target!==this.$refs.resumeBody || e.isComposing || this.busy)return;
        if(key==='b'){e.preventDefault();this.format('bold');}
        if(key==='z'||key==='y'){e.preventDefault();this.undo(key==='y'||e.shiftKey);}
      },
      fill(profile){
        const first=!this.source;
        this.source=profile;
        this.resume=clone(profile.resume||emptyResume());
        if(first || !this.resume.content)this.style=savedLayout(this.resume.content);
        this.pdfDraft=null;this.error='';this.conflicts=[];this.notice='';
        this.past=[];this.future=[];this.lastChange=0;
      },
      async load(){
        if(this.resumeChanged && !window.confirm('重新读取将放弃当前简历草稿，继续吗？'))return;
        this.loading=true;this.error='';this.tools=false;
        try{this.fill(await request());}
        catch(error){this.error=error.message;}
        finally{this.loading=false;}
      },
      reset(){
        if(this.resumeChanged && window.confirm('放弃未保存的修改，恢复上次保存的简历？')){
          this.fill(this.source);this.page=0;
        }
        this.tools=false;
      },
      queueLayout(){
        clearTimeout(this.timer);
        const seq=++this.sequence;
        this.renderError='';
        if(!this.resume.content.trim()){
          this.layout=null;this.page=0;this.rendering=false;return;
        }
        this.rendering=true;
        this.timer=setTimeout(async()=>{
          try{
            const layout=await request(this.pdfInput,'/resume-layout');
            if(seq!==this.sequence)return;
            this.layout=layout;
            this.page=Math.min(this.page,layout.pages.length-1);
          }catch(error){
            if(seq===this.sequence){this.layout=null;this.renderError=error.message;}
          }finally{
            if(seq===this.sequence){
              this.rendering=false;
              if(this.$refs.resumeBody===document.activeElement)this.trackCursor();
            }
          }
        },230);
      },
      rememberStyle(reset=false){
        const {theme,size,density}=this.style;
        try{
          if(reset)localStorage.removeItem(layoutKey);
          else localStorage.setItem(layoutKey,JSON.stringify({theme,size,density}));
        }catch{}
      },
      enlarge(){
        this.zoom=100;
        this.$refs.large.showModal();
        this.$refs.large.scrollTop=0;
        const sheets=this.$refs.large.querySelectorAll('.cv-paper');
        if(this.page && sheets[this.page])this.$refs.large.scrollTop=sheets[this.page].offsetTop-76;
      },
      async exportPdf(){
        if(this.exporting || !this.resume.content.trim() || this.rendering)return;
        this.exporting=true;this.error='';this.notice='';this.layoutTools=false;
        try{
          const name=this.filename;
          download(await request(this.pdfInput,'/resume-pdf'),name);
          this.notice='已导出 '+name+'，原件和已保存版本保持不变。';
        }catch(error){this.error=error.message;}
        finally{this.exporting=false;}
      },
      async locate({index,end=index}){
        if(this.busy)return;
        this.mobile='edit';this.tab='body';this.layoutTools=false;
        await this.$nextTick();
        const box=this.$refs.resumeBody;
        const lines=box.value.split('\n');
        const found=this.layout?.pages.findIndex(p=>p.runs.some(r=>r.index<=index && r.end>=index));
        if(found>=0)this.page=found;
        const start=lines.slice(0,index).reduce((n,s)=>n+s.length+1,0);
        const finish=start+lines.slice(index,end+1).join('\n').length;
        box.focus({preventScroll:true});
        box.setSelectionRange(start,finish);
        const measure=document.createElement('div');
        const styles=getComputedStyle(box);
        Object.assign(measure.style,{position:'fixed',visibility:'hidden',whiteSpace:'pre-wrap',
          overflowWrap:'break-word',width:box.clientWidth+'px',font:styles.font,padding:styles.padding,lineHeight:styles.lineHeight});
        measure.textContent=box.value.slice(0,start)+'a';
        document.body.appendChild(measure);
        box.scrollTop=Math.max(0,measure.offsetHeight-90);
        measure.remove();
      },
      trackCursor(){
        if(!this.layout || this.rendering)return;
        const box=this.$refs.resumeBody;
        const index=box.value.slice(0,box.selectionStart).split('\n').length-1;
        const page=this.layout.pages.findIndex(p=>p.runs.some(r=>r.index<=index && r.end>=index));
        if(page>=0)this.page=page;
      },
      checkpoint(group=false){
        const now=Date.now(), box=this.$refs.resumeBody;
        if(!group || !this.past.length || now-this.lastChange>650){
          this.past.push({text:this.resume.content,caret:box.selectionStart});
          if(this.past.length>70)this.past.shift();
        }
        this.lastChange=group?now:0;this.future=[];this.notice='';
      },
      async undo(redo=false){
        const stack=redo?this.future:this.past;
        if(!stack.length || this.busy)return;
        const box=this.$refs.resumeBody;
        (redo?this.past:this.future).push({text:this.resume.content,caret:box.selectionStart});
        const previous=stack.pop();
        this.resume.content=previous.text;this.lastChange=0;
        await this.$nextTick();
        box.focus();box.setSelectionRange(previous.caret,previous.caret);
      },
      async format(kind){
        const box=this.$refs.resumeBody;
        let {value,selectionStart:start,selectionEnd:end}=box;
        let replacement, offset=0, selected;
        if(kind==='bold'){
          const chosen=value.slice(start,end);
          if(start>=2 && value.slice(start-2,start)==='**' && value.slice(end,end+2)==='**'){
            start-=2;end+=2;replacement=chosen;
          }else if(/^\*\*[^*]+\*\*$/.test(chosen))replacement=chosen.slice(2,-2);
          else{replacement='**'+(chosen||'重点内容')+'**';offset=2;selected=replacement.length-4;}
        }else if(kind==='break'){
          // Clicking a preview line selects it. Insert a break before the
          // selection without deleting the paragraph the user just located.
          const marker=(start && value[start-1]!=='\n'?'\n':'')+'---\n';
          replacement=marker+value.slice(start,end);offset=marker.length;
        }else{
          if(end>start && value[end-1]==='\n')end--;
          start=start?value.lastIndexOf('\n',start-1)+1:0;
          const next=value.indexOf('\n',end);
          end=next<0?value.length:next;
          const prefix={heading:'## ',sub:'### ',bullet:'- '}[kind];
          const lines=value.slice(start,end).split('\n');
          const unformat=lines.every(l=>l.startsWith(prefix));
          replacement=lines.map(l=>unformat?l.slice(prefix.length):prefix+l.replace(/^(?:#{1,6}|[-*+])\s+/,'')).join('\n');
          if(!unformat && lines.length===1)offset=prefix.length;
        }
        this.checkpoint();
        this.resume.content=value.slice(0,start)+replacement+value.slice(end);
        await this.$nextTick();
        box.focus();
        box.setSelectionRange(start+offset,start+offset+(selected??replacement.length-offset));
      },
      versionLabel(item) {
        return (item.current ? '当前 · ' : '') + versionDate.format(new Date(item.createdAt)) + ' · ' + item.label;
      },
      showHistory() {
        this.historyId = (this.source.history.find(item => !item.current) ?? this.source.history[0]).id;
        this.loadVersion();
        this.$refs.history.showModal();
      },
      async loadVersion() {
        const seq = ++this.historySeq;
        this.historical = null;
        this.historyError = '';
        try {
          const data = await request(null, '/version?id=' + encodeURIComponent(this.historyId));
          if (seq === this.historySeq) this.historical = data;
        } catch (error) { if (seq === this.historySeq) this.historyError = error.message; }
      },
      appendFacts() {
        const current = new Set(this.resume.facts.map(f => f.trim()));
        const extra = this.historical.facts.filter(f => !current.has(f.trim()));
        if (!extra.length) { this.historyError = '这些要点已经在当前简历中。'; return; }
        this.resume.facts.push(...extra);
        this.tab='facts';this.mobile='edit';
        this.$refs.history.close();
        this.$nextTick(() => { this.notice = '已在草稿中补充 ' + extra.length + ' 条要点，请核对后保存。'; });
      },
      async downloadVersion() {
        const version = this.historical;
        try { download(await request(null, '/version/attachment?id=' + encodeURIComponent(version.id)), version.attachment); }
        catch (error) { this.historyError = error.message; }
      },
      async restore() {
        if (this.saving || !this.historical || this.resumeChanged || this.historical.id === this.resume.id) return;
        this.saving = true;
        this.historyError = '';
        try {
          const data = await request({ currentId: this.resume.id, id: this.historical.id, confirm: true }, '/restore');
          this.$refs.history.close();
          this.fill(data);this.style=savedLayout(this.resume.content);
          this.page=0;
          await this.$nextTick();
          this.notice = '已切换当前简历，原版本仍可在历史版本中找到。';
          this.$emit('saved');
        } catch (error) {
          this.historyError = error.message;
          this.conflicts = error.conflicts || [];
        } finally { this.saving = false; }
      },
      moveFact(i, step) {
        this.resume.facts.splice(i + step, 0, this.resume.facts.splice(i, 1)[0]);
      },
      async addLine(items, key, value = '') {
        items.push(value);
        await this.$nextTick();
        this.$refs[key]?.at(-1)?.focus();
      },
      async importText(event){
        const [file]=event.target.files;
        event.target.value='';
        if(!file)return;
        const pdf=/\.pdf$/i.test(file.name);
        if(!/\.(txt|md|pdf)$/i.test(file.name) || file.size>(pdf?12*1024*1024:400*1024)){
          this.error='支持 12 MB 以内的 PDF 或 400 KB 以内的 UTF-8 文本、Markdown。';return;
        }
        this.extracting=true;this.error='';this.tools=false;
        try{
          const result=pdf?await request(file,'/import-pdf'):{content:new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())};
          const text=result.content.trim();
          if(!text || text.includes('\0'))throw new Error('请检查文件内容或直接粘贴文字。');
          if(this.resume.content && !window.confirm('用文件中的文字替换编辑区正文？可以撤销，原件和已保存的版本会保留。'))return;
          this.checkpoint();
          this.resume.content=text;
          this.style=savedLayout(text);this.pdfDraft=null;this.page=0;this.tab='body';this.mobile='edit';
          if(!this.resume.label)this.resume.label=file.name.replace(/\.[^.]+$/,'');
          await this.$nextTick();
          this.notice=result.unreadablePages?.length?'第 '+result.unreadablePages.join('、')+' 页未读出文字，请核对原件。':'已导入正文，请核对内容和匹配要点。';
        }catch(error){this.error=error.message || '文件读取失败，请检查编码。';}
        finally{this.extracting=false;}
      },
      async extractCurrentPdf() {
        if (this.extracting || !this.canExtractPdf) return;
        this.error = '';
        this.notice = '';
        this.extracting = true;
        let draftNote;
        try {
          const result = await request(null, '/pdf-text?id=' + encodeURIComponent(this.resume.id));
          if (this.resume.id !== result.id || this.resume.content.trim()) return;
          this.pdfDraft = result;
          this.resume.content = result.content;
          this.style=savedLayout(this.resume.content);
          this.tab='body';this.mobile='edit';
          draftNote = result.unreadablePages.length
            ? '已提取可读页面。第 ' + result.unreadablePages.join('、') + ' 页需对照原件补充。'
            : '已从原件提取正文，可以编辑并保存。';
        } catch (error) { this.error = error.message; }
        finally { this.extracting = false; }
        if (draftNote) {
          await this.$nextTick();
          this.notice = draftNote;
          this.$refs.resumeBody?.focus();
        }
      },
      downloadText() {
        download(new Blob([this.resume.content], {type:'text/plain;charset=utf-8'}), (this.resume.label || '简历') + '.txt');
      },
      async downloadAttachment() {
        try { download(await request(null, '/attachment?id=' + encodeURIComponent(this.resume.id)), this.resume.attachment); }
        catch (error) { this.error = error.message; }
      },
      async review(){
        if(this.busy||!this.resumeChanged)return;
        this.notice='';this.error='';
        if(!this.resume.label.trim()){this.error='请填写简历名称。';this.mobile='edit';await this.$nextTick();this.$refs.name.focus();return;}
        if(!this.resume.content.trim()){this.error='请填写简历正文。';this.mobile='edit';this.tab='body';await this.$nextTick();this.$refs.resumeBody.focus();return;}
        if(!this.resume.facts.some(f=>f.trim())){
          this.tab='facts';this.mobile='edit';this.error='请至少填写一条用于匹配岗位的简历要点。';
          if(!this.resume.facts.length)await this.addLine(this.resume.facts,'facts');
          else{await this.$nextTick();this.$refs.facts[0].focus();}
          return;
        }
        this.$refs.confirm.showModal();
        this.$refs.confirm.querySelector('.confirm-body').scrollTop=0;
      },
      async save(){
        if(this.busy)return;
        this.$refs.confirm.close();
        this.saving=true;
        try{
          const {id,label,content,facts}=this.resume;
          const payload={id,label,content,facts:facts.filter(f=>f.trim())};
          if(this.pdfDraft)payload.pdfDraft=true;
          this.fill(await request({resume:payload}));
          await this.$nextTick();
          this.notice='已保存为当前简历，可从历史版本恢复。';
          this.$emit('saved');
        }catch(error){this.error=error.message;this.conflicts=error.conflicts||[];}
        finally{this.saving=false;}
      },
    },
    template:`
      <section class="cv" aria-label="我的简历" @click="tools=false;layoutTools=false">
        <div class="cv-heading">
          <div><h1>我的简历</h1>
            <span v-if="source" class="cv-state" :class="{unsaved:resumeChanged}">{{resumeChanged?'有未保存的修改':resumeDate?'保存于 '+resumeDate:'新建简历'}}</span>
          </div>
          <div class="cv-actions" v-if="connected">
            <button type="button" v-if="source?.history?.length" class="cv-plain" :disabled="busy" @click="showHistory">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10a9 9 0 1 1 1 7M3 4v6h6m3-3v6l3 2"/></svg>历史版本
            </button>
            <button type="button" class="button" title="Ctrl + S" :disabled="busy||!resumeChanged" @click="review">{{saving?'保存中…':'保存简历'}}</button>
            <button type="button" class="button primary" :disabled="busy||exporting||rendering||!resume.content.trim()||!!renderError" @click="exportPdf">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>{{exporting?'导出中…':'导出 PDF'}}
            </button>
          </div>
        </div>
        <p class="status-line" v-if="!connected">请运行「打开投递看板」来编辑和导出简历。离线快照不包含个人简历。</p>
        <p class="status-line" role="status" v-else-if="loading||extracting">{{loading?'正在读取本地简历…':'正在提取文件中的文字…'}}</p>
        <p class="status-line error" role="alert" v-else-if="error">{{error}}
          <button v-if="!source || conflicts.length" class="profile-link" @click="load">重新读取</button>
        </p>
        <p v-else-if="notice" class="cv-notice" role="status">{{notice}}</p>
        <div v-if="source" class="cv-mobile" role="group" aria-label="简历视图">
          <button :aria-pressed="mobile==='edit'" @click="mobile='edit'">编辑</button>
          <button :aria-pressed="mobile==='preview'" @click="mobile='preview'">预览 PDF</button>
        </div>
        <div class="cv-desk" v-if="source" :data-mobile="mobile">
          <fieldset class="cv-editor" :disabled="busy">
            <div class="cv-file">
              <label>简历名称<input ref="name" maxlength="120" v-model="resume.label" placeholder="例如 AI 应用开发" title="用作版本名和导出文件名"></label>
              <button class="cv-plain" type="button" title="从 PDF、TXT 或 Markdown 导入正文" @click="$refs.file.click()">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5"/></svg>导入
              </button>
              <input type="file" hidden ref="file" accept=".txt,.md,.pdf" @change="importText">
              <div class="cv-pop" @click.stop>
                <button type="button" class="cv-plain cv-icon" :aria-expanded="tools" aria-label="更多简历操作" @click="tools=!tools;layoutTools=false">•••</button>
                <div class="cv-menu" v-if="tools" @click="tools=false">
                  <button v-if="resume.attachment" @click="downloadAttachment">{{hasPdf?'下载 PDF 原件':'下载原件'}}</button>
                  <button v-if="resume.content" @click="downloadText">下载正文 TXT</button>
                  <button @click="load">重新读取</button>
                  <button v-if="resumeChanged" @click="reset">放弃草稿</button>
                </div>
              </div>
            </div>
            <div class="cv-tabs">
              <button :aria-pressed="tab==='body'" @click="tab='body'">简历正文</button>
              <button :aria-pressed="tab==='facts'" @click="tab='facts'">匹配要点 <span>{{resume.facts.filter(f=>f.trim()).length}}</span></button>
              <select v-if="tab==='body' && sections.length" aria-label="定位简历章节" @change="locate({index:Number($event.target.value)});$event.target.value=''">
                <option value="" disabled selected>定位章节</option><option v-for="s in sections" :value="s.index">{{s.title}}</option>
              </select>
            </div>
            <div class="cv-text" v-show="tab==='body'">
              <div class="cv-toolbar" role="group" aria-label="正文排版" @mousedown.prevent>
                <button title="撤销 (Ctrl + Z)" aria-label="撤销" :disabled="!past.length" @click="undo()"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5-6 6 6 6M3 11h10q7 0 7 8"/></svg></button>
                <button title="重做 (Ctrl + Y)" aria-label="重做" :disabled="!future.length" @click="undo(true)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 6 6-6 6m6-6H11q-7 0-7 8"/></svg></button>
                <i></i>
                <button title="将当前行设为章节标题" @click="format('heading')">标题</button>
                <button title="将当前行设为小标题" @click="format('sub')">小标题</button>
                <button aria-label="加粗" title="加粗选中的内容 (Ctrl + B)" @click="format('bold')"><b>B</b></button>
                <button aria-label="项目列表" title="将选中行转换为列表" @click="format('bullet')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1"/></svg></button>
                <i></i><button title="从下一页开始" @click="format('break')">分页</button>
              </div>
              <button v-if="canExtractPdf" class="profile-link cv-extract" @click="extractCurrentPdf">从已保存的 PDF 原件提取正文</button>
              <textarea ref="resumeBody" class="cv-input" v-model="resume.content" aria-label="简历正文" spellcheck="false"
                placeholder="第一行填写姓名，接着写求职方向和联系方式。&#10;&#10;工作经历&#10;公司、职位和任职时间&#10;用项目成果说明你解决了什么问题。&#10;&#10;项目经历&#10;&#10;专业技能&#10;&#10;教育经历"
                @beforeinput="!$event.isComposing && checkpoint(true)" @compositionstart="checkpoint()"
                @keyup="trackCursor" @click="trackCursor"></textarea>
              <div class="cv-bottom">
                <small>{{ resume.content.length.toLocaleString('zh-CN') }} 字符</small>
                <button v-if="resume.attachment" class="profile-link" @click="downloadAttachment">{{hasPdf?'下载 PDF 原件':'下载原件'}}</button>
                <span v-else>可导入 PDF、TXT 或 MD</span>
              </div>
              <p class="cv-warning" v-if="outdated">正文和原件可能不同。导出 PDF 会使用当前正文。</p>
            </div>
            <div class="cv-facts" v-show="tab==='facts'">
              <div class="profile-subhead"><h3>匹配要点</h3>
                <button type="button" class="profile-link" @click="addLine(resume.facts,'facts')">＋ 添加要点</button>
              </div>
              <p class="profile-help">至少填写一条，用于岗位匹配和招呼文案。导出的 PDF 只包含简历正文。</p>
                <div v-for="(fact,i) in resume.facts" :key="i" class="fact-line">
                  <textarea rows="2" ref="facts" :aria-label="'简历要点 ' + (i + 1)" v-model="resume.facts[i]" placeholder="你做了什么，带来了哪些结果"></textarea>
                  <div class="fact-tools">
                    <button class="icon-action" type="button" :disabled="!i" @click="moveFact(i,-1)" :aria-label="'上移要点 ' + (i + 1)">↑</button>
                    <button class="icon-action" type="button" :disabled="i === resume.facts.length - 1" @click="moveFact(i,1)" :aria-label="'下移要点 ' + (i + 1)">↓</button>
                    <button class="icon-action remove" type="button" @click="resume.facts.splice(i,1)" :aria-label="'移除要点 ' + (i + 1)">×</button>
                  </div>
                </div>
              <button v-if="!resume.facts.length" class="button" @click="addLine(resume.facts,'facts')">添加第一条要点</button>
            </div>
          </fieldset>
          <section class="cv-preview" aria-label="简历预览">
            <div class="cv-viewbar">
              <h2>A4 预览</h2>
              <div class="cv-pager" v-if="count">
                <button aria-label="上一页" :disabled="!page" @click="page--">‹</button>
                <span>{{page+1}} / {{count}}</span>
                <button aria-label="下一页" :disabled="page+1>=count" @click="page++">›</button>
              </div>
              <div class="cv-pop" @click.stop>
                <button class="cv-plain" :aria-expanded="layoutTools" @click="layoutTools=!layoutTools;tools=false">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></svg>排版
                </button>
                <div class="cv-menu cv-options" v-if="layoutTools" @change="rememberStyle()">
                  <label>主题色<select v-model="style.theme"><option value="blue">深蓝</option><option value="ink">墨黑</option><option value="green">松绿</option></select></label>
                  <label>正文字号<select v-model.number="style.size"><option v-for="size in [9.5,10,10.5,11,12]" :value="size">{{size}} pt</option></select></label>
                  <label>行距<select v-model="style.density"><option value="compact">紧凑</option><option value="normal">标准</option><option value="loose">宽松</option></select></label>
                  <label><input type="checkbox" v-model="style.clean">整理 PDF 断行和原页码</label>
                  <small>仅影响预览和导出，保留编辑区原文。</small>
                  <button class="button" @click="style=defaultLayout(resume.content);rememberStyle(true)">恢复默认排版</button>
                </div>
              </div>
              <button class="cv-plain" title="放大预览全部页面" aria-label="放大预览" :disabled="!count||rendering" @click="enlarge">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6"/></svg>
              </button>
            </div>
            <div class="cv-canvas" :aria-busy="rendering">
              <cv-page v-if="currentPage" :layout="layout" :page="currentPage" interactive @locate="locate"></cv-page>
              <div v-else class="cv-paper cv-empty">
                <svg viewBox="0 0 48 56" aria-hidden="true"><path d="M6 2h24l12 12v40H6zM30 2v13h12M14 24h20m-20 8h20m-20 8h12"/></svg>
                <h3>{{renderError?'排版未完成':rendering?'正在排版…':'在这里查看简历'}}</h3>
                <p>{{renderError|| (rendering?'':'粘贴正文或导入文件后，就能预览每一页。')}}</p>
              </div>
            </div>
            <p class="cv-hint">{{rendering?'正在更新预览…':currentPage?'点击预览文字，定位到对应的正文。':'导出 PDF 时使用当前编辑内容。'}}</p>
          </section>
        </div>
        <dialog ref="large" class="cv-large" aria-label="放大预览" @click.self="$refs.large.close()">
          <div><strong>简历预览</strong><span>A4 · {{count}} 页</span>
            <div class="cv-zoom">
              <button type="button" aria-label="缩小" :disabled="zoom<=100" @click="zoom-=25">−</button>
              <button type="button" aria-label="适应页面宽度" @click="zoom=100">{{zoom}}%</button>
              <button type="button" aria-label="放大" :disabled="zoom>=275" @click="zoom+=25">＋</button>
            </div>
            <button type="button" class="button" @click="$refs.large.close()">返回编辑</button>
            <button type="button" class="button primary" :disabled="exporting" @click="exportPdf">导出 PDF</button>
          </div>
          <p v-if="error" role="alert">{{error}}</p>
          <section :style="{width:zoom+'%'}">
            <cv-page v-for="(p,i) in layout?.pages" :key="i" :layout="layout" :page="p"></cv-page>
          </section>
        </dialog>
        <dialog ref="history" v-if="source" class="resume-confirm history-dialog" aria-labelledby="history-title"
          @close="historySeq++; historical = null">
          <div class="confirm-heading">
            <h2 id="history-title">简历历史版本</h2>
            <p>{{ source.history?.length === 1 ? '目前只有一个版本。下次保存修改后，可以在这里恢复旧版。' : '选择版本预览。恢复后仅切换本地当前简历，已投递的记录会保留。' }}</p>
            <select aria-label="选择简历版本" v-model="historyId" :disabled="saving" @change="loadVersion">
              <option v-for="item in source.history" :key="item.id" :value="item.id">{{ versionLabel(item) }}</option>
            </select>
            <p v-if="historyError" class="status-line error" role="alert">{{ historyError }}</p>
          </div>
          <div class="confirm-body" v-if="historical" :key="historical.id">
            <p class="profile-help" v-if="versionChanges.length">和当前版本有差异的部分为{{ versionChanges.join('、') }}。</p>
            <h3>{{ historical.label }}</h3>
            <ul><li v-for="(fact,i) in historical.facts" :key="i">{{ fact }}</li></ul>
            <button class="profile-link" type="button" v-if="historical.attachment" @click="downloadVersion">下载原件 · {{ historical.attachment }}{{ historical.fileOutdated ? '（需要更新）' : '' }}</button>
            <p class="resume-text" v-if="historical.content">{{ historical.content }}</p>
            <p class="profile-help" v-else-if="historical.attachment">这个版本没有保存正文，恢复前可以先下载原件核对。</p>
            <p class="profile-help" v-else>这个版本仅保留了要点。你可以把要点加入当前简历的草稿，原有内容会保留。</p>
          </div>
          <div class="confirm-body" v-else>{{ historyError ? '' : '正在读取简历…' }}</div>
          <div class="confirm-actions">
            <small v-if="resumeChanged && (historical?.content || historical?.attachment)">切换版本前，请先保存或撤销简历修改。</small>
            <button type="button" class="button" :disabled="saving" @click="$refs.history.close()">关闭</button>
            <button type="button" class="button primary" v-if="historical && !historical.content && !historical.attachment && historyId !== resume.id"
              :disabled="saving || !historical.facts.length" @click="appendFacts">将要点加入草稿</button>
            <button type="button" class="button primary" v-else-if="historyId !== resume.id" :disabled="saving || !historical || resumeChanged" @click="restore">确认恢复此版本</button>
          </div>
        </dialog>
        <dialog ref="confirm" class="resume-confirm" aria-labelledby="profile-confirm-title" v-if="source">
          <div class="confirm-heading"><h2 id="profile-confirm-title">确认当前简历</h2>
            <p>保存后求职助手将使用这份简历，历史投递保留原版本。招聘网站的简历不会自动修改。</p>
          </div>
          <div class="confirm-body">
            <h3>{{ resume.label }}</h3>
            <ul><li v-for="(fact,i) in resume.facts.filter(f => f.trim())" :key="i">{{ fact }}</li></ul>
            <p class="resume-text">{{ resume.content }}</p>
          </div>
          <div class="confirm-actions">
            <button type="button" class="button" @click="$refs.confirm.close()">返回编辑</button>
            <button type="button" class="button primary" @click="save">确认保存</button>
          </div>
        </dialog>
      </section>
    `,
  };
})();

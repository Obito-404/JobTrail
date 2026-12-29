(() => {
  'use strict';
  const request = window.JobTrailProfileRequest;
  const clone = data => JSON.parse(JSON.stringify(data));
  const different = (a, b) => JSON.stringify(a) !== JSON.stringify(b);
  const emptyResume = () => ({ id: null, label: '', content: '', facts: [] });
  const date = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium' });
  const versionDate = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'medium' });
  const fields=['label','content','facts','format'];
  const styles={title:'姓名',role:'求职方向',contact:'联系方式',section:'章节标题',sub:'小标题',body:'正文',bullet:'项目列表'};
  function download(blob, name) {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
  // Existing users may have local print settings from before styles were versioned.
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


  window.JobTrailResume={
    props:{active:Boolean,connected:Boolean},
    emits:['saved','draft'],
    data(){
      return {
        source:null, resume:emptyResume(), pdfDraft:null, loading:false, saving:false, extracting:false, externalUpdate:false,
        error:'',notice:'',conflicts:[],historyId:'',historical:null,historyError:'',historySeq:0,
        savedTypography:null,style:defaultLayout(''),layout:null,rendering:false,renderError:'',timer:null,sequence:0,exporting:false,
        mountEditor:null,editor:null,paper:{content:'',format:[],sections:[]},cursor:{kind:'body',index:0},
        styles,menu:'',zoom:0,available:0,observer:null,originalText:true,showRaw:false,disposed:false,
        suggestions:['个人简介','工作经历','项目经历','专业技能','教育经历','实习经历','荣誉奖项','自定义章节'],
      };
    },
    computed:{
      resumeChanged() {
        if (!this.source) return false;
        const original = this.source.resume || emptyResume();
        return different(this.typography,this.savedTypography) || fields.some(k => different(this.resume[k], original[k]));
      },
      versionChanges() {
        const current = this.source?.resume;
        if (!this.historical || !current) return [];
        const names = { label:'名称', facts:'简历要点', content:'正文', format:'段落样式', typography:'排版', attachment:'原件', fileOutdated:'附件状态' };
        return Object.keys(names).filter(key => different(current[key], this.historical[key])).map(key => names[key]);
      },
      resumeDate() { return this.resume.createdAt ? date.format(new Date(this.resume.createdAt)) : ''; },
      hasPdf() { return /\.pdf$/i.test(this.resume.attachment || ''); },
      canExtractPdf() { return !this.resume.content.trim() && this.hasPdf; },
      busy(){return this.saving || this.loading || this.extracting;},
      sections(){return this.paper.sections;},
      activeSection(){return this.sections.findLast(section=>section.index<=this.cursor.index)?.offset;},
      count(){return this.layout?.pages.length || 1;},
      typography(){
        const {theme,density,size}=this.style;
        return {theme,density,size};
      },
      pdfInput(){
        const {content,format}=this.paper;
        return {content,format,...this.typography};
      },
      hasText(){return !!this.paper.content.trim();},
      canExport(){return !this.busy && !this.exporting && this.hasText && !this.rendering && !this.renderError;},
      outline(){return this.available>=1110 && this.zoom<=100;},
      reflow(){return this.available>0 && this.available<670 && this.zoom===0;},
      scale(){
        if(this.reflow || !this.available)return 1;
        const fit=(this.available-8)/(595.28*4/3);
        return this.zoom>0?this.zoom/100:Math.min(1,fit);
      },
      pageStyle(){
        const {family='DengXian',accent='#214f9b',height=841.89,width=595.28,pageGap=18,margin=39}=this.layout||{};
        return {'--paper-width':width+'pt','--paper-height':height+'pt','--paper-gap':pageGap+'pt',
          '--paper-color':accent,'--paper-inset':margin+'pt','--paper-font':family+', Microsoft YaHei, sans-serif',
          '--paper-size':this.style.size+'pt','--paper-leading':{compact:1.28,normal:1.51,loose:1.72}[this.style.density],
          zoom:this.scale};
      },
      filename(){return (this.resume.label.trim().replace(/[\\/:*?"<>|\u0000-\u001f]/g,'-').replace(/\.pdf$/i,'').slice(0,120) || '简历')+'.pdf';},
    },
    watch:{
      resumeChanged(value){
        this.$emit('draft',value);this.notice='';
        if(!value && this.externalUpdate)this.syncSaved().catch(error=>{this.error=error.message;});
      },
      pdfInput(){this.queueLayout();},
      busy(value){this.editor?.setEditable(!value);},
      active(value){if(!value)this.menu='';},
    },
    mounted(){
      window.addEventListener('beforeunload',this.guard);
      window.addEventListener('keydown',this.shortcut);
      document.addEventListener('pointerdown',this.dismiss);
      if(this.connected)this.load();
    },
    beforeUnmount(){
      this.disposed=true;this.sequence++;this.historySeq++;clearTimeout(this.timer);
      this.editor?.destroy();
      this.observer?.disconnect();
      document.removeEventListener('pointerdown',this.dismiss);
      window.removeEventListener('beforeunload',this.guard);
      window.removeEventListener('keydown',this.shortcut);
    },
    methods:{
      guard(e){if(this.resumeChanged){e.preventDefault();e.returnValue='';}},
      dismiss(e){if(!e.target.closest('.cv-pop'))this.menu='';},
      toggle(key){this.menu=this.menu===key?'':key;},
      shortcut(e){
        if(!this.active || this.$el.querySelector('dialog[open]'))return;
        if(e.key==='Escape')this.menu='';
        if((e.ctrlKey||e.metaKey) && e.key.toLowerCase()==='s'){
          e.preventDefault();this.review();
        }
      },
      async syncSaved(){
        if(this.busy || this.exporting)return false;
        if(!this.source)return;
        const source=this.source;
        const profile=await request();
        if(this.disposed || this.busy || this.exporting || source!==this.source)return false;
        if(profile.resume?.id===source.resume?.id){
          this.externalUpdate=false;
          this.source.history=profile.history;
        }else if(this.resumeChanged || this.pdfDraft){
          this.externalUpdate=true;
        }else await this.fill(profile);
      },
      async load(){
        if(this.busy)return;
        if(this.resumeChanged && !window.confirm('重新读取将放弃当前简历草稿，继续吗？'))return;
        this.loading=true;this.error='';this.menu='';
        try{
          const [profile,mod]=await Promise.all([request(),import('./resume-document.mjs')]);
          if(this.disposed)return;
          this.mountEditor=mod.mountDocument;
          await this.fill(profile);
        }catch(error){
          this.error=error instanceof TypeError?'无法加载编辑器，请重新运行「打开投递看板」。':error.message;
        }finally{this.loading=false;}
      },
      async fill(profile,keep=false){
        this.externalUpdate=false;
        this.source=profile;
        this.resume=clone(profile.resume||emptyResume());
        this.pdfDraft=null;this.error='';this.conflicts=[];this.notice='';
        if(!keep)this.style={...savedLayout(this.resume.content),...this.resume.typography};
        this.savedTypography=this.typography;
        if(keep){this.editor.saved();this.originalText=true;return;}
        this.showRaw=false;
        await this.$nextTick();
        if(this.disposed)return;
        this.openEditor();
        if(!this.observer){
          this.observer=Vue.markRaw(new ResizeObserver(([entry])=>{
            if(entry.contentRect.width>0)this.available=entry.contentRect.width;
          }));
          this.observer.observe(this.$refs.stage);
        }
      },
      openEditor(){
        this.editor?.destroy();
        const {content,format}=this.resume;
        this.editor=Vue.markRaw(this.mountEditor(this.$refs.host,{content,format,clean:this.style.clean&&!this.showRaw},{
          onDocument:(data,original)=>{
            this.originalText=original;
            const value=original?(this.source.resume||emptyResume()):data;
            this.resume.content=value.content;
            this.resume.format=value.format;
            this.paper=Vue.markRaw(data);
            this.notice='';
          },
          onSelection:cursor=>{this.cursor=cursor;},
        }));
        this.editor.setEditable(!this.busy);
      },
      reset(){
        if(this.resumeChanged && window.confirm('放弃未保存的修改，恢复上次保存的简历？'))this.fill(this.source);
        this.menu='';
      },
      format(action,value){
        if(!this.busy)this.editor?.command(action,value);
        this.menu='';
      },
      jump(section){this.editor.jump(section.offset);this.menu='';},
      async showFacts(){
        this.menu='';
        this.$refs.factDialog.showModal();
        if(!this.resume.facts.length)await this.addLine(this.resume.facts,'facts');
      },
      queueLayout(){
        clearTimeout(this.timer);
        const seq=++this.sequence;
        this.renderError='';
        if(!this.hasText){
          this.layout=null;this.rendering=false;
          this.editor?.paint([]);
          return;
        }
        this.rendering=true;
        this.timer=setTimeout(async()=>{
          try{
            const plan=await request(this.pdfInput,'/resume-layout');
            if(seq!==this.sequence)return;
            this.layout=Vue.markRaw(plan);
            this.editor.paint(plan.flow,true);
          }catch(error){
            if(seq===this.sequence){
              this.layout=null;this.renderError=error.message;this.editor?.paint([]);
            }
          }finally{if(seq===this.sequence)this.rendering=false;}
        },this.layout?190:0);
      },
      async exportPdf(){
        if(!this.canExport)return;
        this.exporting=true;this.error='';this.notice='';this.menu='';
        try{
          const name=this.filename;
          download(await request(this.pdfInput,'/resume-pdf'),name);
          this.notice='已导出 '+name+'。';
        }catch(error){this.error=error.message;}
        finally{this.exporting=false;}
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
        this.$refs.history.close();
        this.showFacts();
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
          await this.fill(data);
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
        if(this.hasText && !window.confirm('用文件中的文字替换这份简历？可以撤销，原件和已保存的版本会保留。'))return;
        this.extracting=true;this.error='';this.menu='';
        try{
          const result=pdf?await request(file,'/import-pdf'):{content:new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer())};
          const text=result.content.trim();
          if(!text || text.includes('\0'))throw new Error('请检查文件内容或直接粘贴文字。');
          this.style=savedLayout(text);this.pdfDraft=null;
          this.editor.replace({content:text,clean:this.style.clean});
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
          this.style=savedLayout(result.content);
          this.editor.replace({content:result.content,clean:this.style.clean});
          draftNote = result.unreadablePages.length
            ? '已提取可读页面。第 ' + result.unreadablePages.join('、') + ' 页需对照原件补充。'
            : '已从原件提取正文，可以编辑并保存。';
        } catch (error) { this.error = error.message; }
        finally { this.extracting = false; }
        if (draftNote) {
          await this.$nextTick();
          this.notice = draftNote;
          this.editor.focus();
        }
      },
      downloadText() {
        download(new Blob([this.paper.content], {type:'text/plain;charset=utf-8'}), (this.resume.label || '简历') + '.txt');
      },
      async downloadAttachment() {
        try { download(await request(null, '/attachment?id=' + encodeURIComponent(this.resume.id)), this.resume.attachment); }
        catch (error) { this.error = error.message; }
      },
      async review(){
        if(this.busy||!this.resumeChanged)return;
        this.notice='';this.error='';
        if(!this.resume.label.trim()){this.error='请填写简历名称。';this.$refs.name.focus();return;}
        if(!this.hasText){this.error='请填写简历正文。';this.editor.focus();return;}
        if(!this.resume.facts.some(f=>f.trim())){
          await this.showFacts();
          this.$refs.facts[0].focus();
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
          const {id,label,content,facts,format}=this.resume;
          const payload={id,label,content,format,typography:this.typography,facts:facts.filter(f=>f.trim())};
          if(this.pdfDraft)payload.pdfDraft=true;
          await this.fill(await request({resume:payload}),true);
          await this.$nextTick();
          this.notice='已保存为当前简历，可从历史版本恢复。';
          this.$emit('saved');
        }catch(error){this.error=error.message;this.conflicts=error.conflicts||[];}
        finally{this.saving=false;}
      },
    },
    template:`
      <section class="cv" aria-label="我的简历">
        <div class="cv-top">
        <div class="cv-heading">
          <div class="cv-title">
            <h1>我的简历</h1>
            <label v-if="source" class="cv-name" title="修改简历名称和导出文件名">
              <input ref="name" aria-label="简历名称" placeholder="填写简历名称" v-model="resume.label" maxlength="120" :disabled="busy">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l4 4M4 20l5-1L21 7a3 3 0 0 0-4-4L5 15z"/></svg>
            </label>
            <span v-if="source" class="cv-state" :class="{unsaved:resumeChanged}" :title="resumeDate?'保存于 '+resumeDate:''">
              <i></i>{{resumeChanged?'未保存':resumeDate?'已保存':'新建简历'}}
            </span>
          </div>
          <div class="cv-actions" v-if="connected">
            <button class="cv-plain" type="button" aria-label="导入" title="导入 PDF、TXT 或 Markdown" :disabled="!editor || busy" @click="$refs.file.click()">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5"/></svg>导入
            </button>
            <input type="file" hidden ref="file" accept=".txt,.md,.pdf" @change="importText">
            <button type="button" v-if="source?.history?.length" class="cv-plain" :disabled="busy" @click="showHistory" aria-label="历史版本">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 10a9 9 0 1 1 1 7M3 4v6h6m3-3v6l3 2"/></svg><span>历史版本</span>
            </button>
            <div v-if="source" class="cv-pop">
              <button type="button" class="cv-tool" :disabled="busy" aria-label="更多简历操作" title="更多简历操作" :aria-expanded="menu==='file'" @click="toggle('file')">
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="4" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="20" cy="12" r="1"/></svg>
              </button>
              <div v-if="menu==='file'" class="cv-menu" @click="menu=''">
                <button v-if="!outline" @click="showFacts">匹配要点</button>
                <button v-if="resume.attachment" @click="downloadAttachment">{{hasPdf?'下载 PDF 原件':'下载原件'}}</button>
                <button v-if="hasText" @click="downloadText">下载正文 TXT</button>
                <button v-if="resumeChanged" @click="reset">放弃草稿</button>
                <button @click="load">重新读取</button>
              </div>
            </div>
            <button type="button" class="button" aria-label="保存简历" title="Ctrl + S" :disabled="busy||!resumeChanged" @click="review">{{saving?'保存中…':'保存简历'}}</button>
            <button type="button" class="button primary" :disabled="!canExport" @click="exportPdf">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"/></svg>{{exporting?'导出中…':'导出 PDF'}}
            </button>
          </div>
        </div>
        <p class="status-line" v-if="!connected">请运行「打开投递看板」来编辑和导出简历。离线快照不包含个人简历。</p>
        <p class="status-line" role="status" v-else-if="loading||extracting">{{loading?'正在读取本地简历…':'正在提取文件中的文字…'}}</p>
        <p class="status-line error" role="alert" v-else-if="error||renderError">{{error||renderError}}
          <button v-if="!editor || conflicts.length" class="profile-link" @click="load">重新读取</button>
        </p>
        <p v-else-if="notice" class="cv-notice" role="status">{{notice}}</p>
        <p v-if="externalUpdate" class="status-line" role="status">本机有新版简历。当前草稿已保留，请先复制需要的内容。
          <button class="profile-link" @click="load">重新读取</button>
        </p>
        <template v-if="source">
          <div class="cv-ribbon" role="group" aria-label="简历编辑工具" @mousedown="$event.target.closest('button') && $event.preventDefault()">
            <div class="cv-pop" v-if="!outline">
              <button class="cv-tool" title="简历目录" aria-label="简历目录" :aria-expanded="menu==='index'" @click="toggle('index')">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 5h16v14H4zM10 5v14"/></svg>
              </button>
              <div class="cv-menu cv-index" v-if="menu==='index'">
                <button v-for="s in sections" :key="s.offset" @click="jump(s)">{{s.title}}</button>
                <button @click="showFacts">匹配要点</button>
              </div>
            </div>
            <button class="cv-tool" title="撤销 (Ctrl + Z)" aria-label="撤销" :disabled="!cursor.undo" @click="format('undo')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5-6 6 6 6M3 11h10q7 0 7 8"/></svg></button>
            <button class="cv-tool" title="重做 (Ctrl + Y)" aria-label="重做" :disabled="!cursor.redo" @click="format('redo')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5 6 6-6 6m6-6H11q-7 0-7 8"/></svg></button>
            <i></i>
            <select class="cv-kind" aria-label="段落样式" :value="cursor.kind" @change="format('kind',$event.target.value)">
              <option v-for="(title,key) in styles" :value="key">{{title}}</option>
            </select>
            <button class="cv-tool" title="加粗 (Ctrl + B)" aria-label="加粗" :aria-pressed="cursor.bold" @click="format('bold')"><b>B</b></button>
            <button class="cv-tool" title="项目列表" aria-label="项目列表" :aria-pressed="cursor.kind==='bullet'" @click="format('bullet')">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1"/></svg>
            </button>
            <button class="cv-tool" title="在光标处分页或取消分页 (Ctrl + Enter)" aria-label="分页" :aria-pressed="cursor.pageBreak" @click="format('pageBreak')">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8V3h14v5m0 8v5H5v-5M2 12h3m5 0h4m5 0h3"/></svg><span>分页</span>
            </button>
            <i></i>
            <div class="cv-pop">
              <button class="cv-tool" title="添加章节" aria-label="添加章节" :aria-expanded="menu==='insert'" @click="toggle('insert')">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M4 12h16"/></svg><span>添加章节</span>
              </button>
              <div class="cv-menu cv-insert" v-if="menu==='insert'">
                <button v-for="item in suggestions" @click="format('section',item)">{{item}}</button>
              </div>
            </div>
            <div class="cv-grow"></div>
            <div class="cv-pop">
              <button class="cv-tool" title="排版" aria-label="排版" :aria-expanded="menu==='style'" @click="toggle('style')">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h3m6 0h9M3 17h9m6 0h3"/><circle cx="9" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></svg><span>排版</span>
              </button>
              <div class="cv-menu cv-options" v-if="menu==='style'">
                <label>主题色<select v-model="style.theme"><option value="blue">深蓝</option><option value="ink">墨黑</option><option value="green">松绿</option></select></label>
                <label>正文字号<select v-model.number="style.size"><option v-for="size in [9.5,10,10.5,11,12]" :value="size">{{size}} pt</option></select></label>
                <label>行距<select v-model="style.density"><option value="compact">紧凑</option><option value="normal">标准</option><option value="loose">宽松</option></select></label>
                <label v-if="available<640">显示比例<select aria-label="缩放" v-model.number="zoom">
                  <option :value="0">自适应</option><option :value="-1">A4 纸张宽度</option>
                  <option v-for="value in [75,100,125,150]" :value="value">{{value}}%</option>
                </select></label>
                <small v-if="available<640">导出为 {{count}} 页 A4 简历</small>
                <label v-if="originalText && !resume.format && style.clean"><input type="checkbox" v-model="showRaw" @change="openEditor()">保留原 PDF 断行和页码</label>
                <button class="button" @click="style=defaultLayout(resume.content)">恢复默认排版</button>
              </div>
            </div>
            <i></i>
            <span class="cv-pages">A4 · {{count}} 页</span>
            <select class="cv-scale" aria-label="缩放" v-if="available>=640" v-model.number="zoom">
              <option :value="0">适合宽度</option>
              <option v-for="value in [75,90,100,110,125,150]" :value="value">{{value}}%</option>
            </select>
          </div>
        </template>
        </div>
        <template v-if="source">
          <div class="cv-stage" ref="stage">
            <aside v-if="outline" class="cv-outline" aria-label="简历目录">
              <h2>简历目录</h2>
              <nav aria-label="定位到章节">
                <button @click="jump({offset:0})" :aria-current="activeSection==null">基本信息</button>
                <button v-for="s in sections" :key="s.offset" @click="jump(s)" :aria-current="activeSection===s.offset">{{s.title}}</button>
              </nav>
              <button class="cv-fact-button" aria-label="匹配要点" @click="showFacts">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 12h16M12 4v16" opacity=".3"/><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/></svg>
                匹配要点 <small>{{resume.facts.filter(f=>f.trim()).length}}</small>
              </button>
            </aside>
            <div class="cv-scroll" ref="scroll">
              <div class="cv-stack" :class="{'cv-reflow':reflow || !!renderError,'cv-empty':!hasText}" :style="pageStyle">
                <div class="cv-sheets" aria-hidden="true">
                  <div v-for="n in count" :key="n"><span v-if="count>1">{{n}} / {{count}}</span></div>
                </div>
                <div class="cv-host" ref="host"></div>
                <div class="cv-start" v-if="!hasText">
                  <p>在这里输入姓名</p>
                  <small>按 Enter 继续填写求职方向和联系方式，也可以粘贴整份简历。</small>
                  <button class="button" @click="canExtractPdf?extractCurrentPdf():$refs.file.click()">{{canExtractPdf?'从 PDF 原件提取正文':'导入已有简历'}}</button>
                </div>
              </div>
            </div>
          </div>
          <dialog ref="factDialog" class="resume-confirm" aria-labelledby="cv-facts-title" @close="resume.facts=resume.facts.filter(f=>f.trim())">
            <div class="confirm-heading">
              <h2 id="cv-facts-title">匹配要点</h2>
              <p>至少填写一条，用于岗位匹配和招呼文案。导出的 PDF 只包含简历上的内容。</p>
            </div>
            <div class="confirm-body cv-facts">
                <div v-for="(fact,i) in resume.facts" :key="i" class="fact-line">
                  <textarea rows="2" ref="facts" :aria-label="'简历要点 ' + (i + 1)" v-model="resume.facts[i]" placeholder="你做了什么，带来了哪些结果"></textarea>
                  <div class="fact-tools">
                    <button class="icon-action" type="button" :disabled="!i" @click="moveFact(i,-1)" :aria-label="'上移要点 ' + (i + 1)">↑</button>
                    <button class="icon-action" type="button" :disabled="i === resume.facts.length - 1" @click="moveFact(i,1)" :aria-label="'下移要点 ' + (i + 1)">↓</button>
                    <button class="icon-action remove" type="button" @click="resume.facts.splice(i,1)" :aria-label="'移除要点 ' + (i + 1)">×</button>
                  </div>
                </div>
              <button type="button" class="profile-link" @click="addLine(resume.facts,'facts')">＋ 添加要点</button>
            </div>
            <div class="confirm-actions">
              <small>保存简历时一起生效</small>
              <button class="button primary" @click="$refs.factDialog.close()">完成</button>
            </div>
          </dialog>
        </template>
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
            <p v-if="!originalText && !source.resume?.format && style.clean && !showRaw" class="profile-help">将保存整理断行和页码后的正文，原版本和附件可在历史版本中查看。</p>
            <p class="resume-text">{{ originalText ? resume.content : paper.content }}</p>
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

(() => {
  const kindNames={ai:'AI 判断',system:'进度',action:'操作',warning:'需留意'};
  const states={running:'运行中',complete:'已完成',partial:'部分完成',failed:'未完成',stopped:'已停止'};
  const clock=iso=>new Date(iso).toLocaleTimeString('zh-CN',{hour12:false});
  const stamp=iso=>new Date(iso).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit',second:'2-digit',hour12:false});
  window.JobTrailActivity={
    props:['info','compact'],
    emits:['refresh'],
    data() {
      return {selected:'',runId:null,status:null,events:[],kind:'',site:'',paused:false,error:false,
        kindNames,states,limit:200,filters:[['','全部'],['ai','AI 判断'],['action','操作'],['warning','需留意']]};
    },
    computed:{
      latest(){return this.info.runs[0];},
      current(){return this.info.runs.find(r=>r.id===(this.selected || this.runId)) ?? (!this.selected ? this.latest:null);},
      live(){return this.status==='running' && !this.selected;},
      sites(){return [...new Set(this.events.map(e=>e.platform).filter(Boolean))];},
      rows(){return this.events.filter(e=>(!this.site || e.platform===this.site) && (!this.kind || e.kind===this.kind)).reverse();},
      last(){return this.events.at(-1);},
      refreshKey(){return [this.latest?.id,this.latest?.status,this.info.config.enabled].join('/');},
    },
    watch:{
      selected(){this.reset();},
      refreshKey(){
        if (this.selected && !this.info.runs.some(r=>r.id===this.selected)) this.selected='';
        else if (!this.selected) this.reset();
      },
    },
    mounted(){
      this.generation=0;
      this.load();
      document.addEventListener('visibilitychange',this.visibility);
    },
    beforeUnmount(){
      this.cancel();
      document.removeEventListener('visibilitychange',this.visibility);
    },
    methods:{
      clock,stamp,
      name(id){return this.info.choices.find(p=>p.id===id)?.name ?? ({boss:'BOSS直聘',liepin:'猎聘',zhaopin:'智联招聘','51job':'前程无忧'})[id] ?? '本地';},
      cancel(){
        clearTimeout(this.timer);
        this.generation++;
      },
      visibility(){
        this.cancel();
        if (!document.hidden) this.load();
      },
      reset(){
        this.cancel();
        this.events=[];
        this.status=null;
        this.runId=null;
        this.kind=this.site='';
        this.paused=false;
        this.load();
      },
      toggle(){
        this.paused=!this.paused;
        this.cancel();
        if (!this.paused) this.load();
      },
      async load(){
        if (document.hidden || this.paused) return;
        const version=++this.generation;
        clearTimeout(this.timer);
        const query=new URLSearchParams({after:String(this.last?.seq ?? 0)});
        if (this.selected) query.set('run',this.selected);
        try {
          const data=await window.JobTrailProfileRequest(null,'/automation/activity?'+query);
          if (this.generation!==version) return;
          if (this.runId!==data.runId) {
            this.events=[];
            this.site='';
          }
          this.runId=data.runId;
          this.status=data.status;
          this.limit=data.limit;
          this.events=this.events.concat(data.events).slice(-data.limit);
          if (this.site && !this.sites.includes(this.site)) this.site='';
          this.error=false;
          if (!this.selected && ((this.latest?.id ?? null)!==data.runId || (this.latest?.status ?? null)!==data.status)) {
            this.$emit('refresh');
          }
        } catch {
          if (this.generation!==version) return;
          this.error=true;
        }
        if (this.generation!==version || document.hidden || this.paused) return;
        if (this.error || (!this.selected && (this.live || this.info.config.enabled))) {
          this.timer=setTimeout(this.load,this.error?5000:this.live?1000:4000);
        }
      },
    },
    template:`
      <small v-if="compact" class="activity-now" role="status">
        <template v-if="error">　进度暂不可用，正在重连</template>
        <template v-else-if="live && last">　{{clock(last.at)}}　{{name(last.platform)}} · {{last.title}}</template>
      </small>
      <section v-else class="panel activity-panel" aria-label="运行日志">
        <header>
          <div class="activity-heading">
            <h2>运行日志</h2>
            <span v-if="status" class="activity-state" :class="{live:live&&!paused&&!error}">{{ error?'重新连接中':paused?'刷新已暂停':states[status] }}</span>
          </div>
          <select v-if="info.runs.length" v-model="selected" aria-label="选择运行记录">
            <option value="">最新一轮</option>
            <option v-for="r in info.runs.slice(1)" :key="r.id" :value="r.id">{{stamp(r.startedAt)}} · {{states[r.status]}}</option>
          </select>
        </header>
        <div v-if="current || events.length" class="activity-meta">
          <span v-if="current">{{stamp(current.startedAt)}} 开始</span>
          <span v-if="live && !paused && !error">每秒读取本地新增记录</span>
          <span v-if="events.length>=limit">保留最近 {{limit}} 条</span>
          <button v-if="live || paused" type="button" class="profile-link" @click="toggle">{{paused?'继续刷新':'暂停刷新'}}</button>
        </div>
        <div v-if="events.length" class="activity-tools">
          <div role="group" aria-label="筛选日志">
            <button v-for="[id,label] in filters" type="button" :key="id" :aria-pressed="kind===id" @click="kind=id">{{label}}</button>
          </div>
          <select v-if="sites.length>1" aria-label="筛选日志平台" v-model="site">
            <option value="">全部平台</option>
            <option v-for="p in sites" :key="p" :value="p">{{name(p)}}</option>
          </select>
        </div>
        <p v-if="error" class="activity-note" role="status">无法读取本地日志，稍后自动重试。</p>
        <ol v-if="rows.length" class="activity-rows" aria-label="最近操作，最新在前" tabindex="0">
          <li v-for="row in rows" :key="row.seq" :class="'activity-'+row.kind">
            <time :datetime="row.at">{{clock(row.at)}}</time>
            <span class="activity-kind">{{kindNames[row.kind]}}</span>
            <span class="activity-site">{{name(row.platform)}}</span>
            <div><strong>{{row.title}}</strong><p v-if="row.detail">{{row.detail}}</p></div>
          </li>
        </ol>
        <p v-else-if="!error" class="activity-note">{{ events.length ? '没有符合筛选条件的日志。' : current ? '本轮暂无可显示的日志。' : '任务开始后，这里会显示平台进度、AI 判断摘要和发送结果。' }}</p>
      </section>`,
  };
})();

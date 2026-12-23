(() => {
  const kindNames={ai:'AI 判断',system:'进度',action:'操作',warning:'需留意'};
  const clock=iso=>new Date(iso).toLocaleTimeString('zh-CN',{hour12:false});
  window.JobTrailActivity={
    props:['info','compact','run'],
    emits:['refresh'],
    data() {
      return {runId:null,loaded:false,status:null,events:[],kind:'',site:'',paused:false,error:false,
        kindNames,limit:200,filters:[['','全部'],['ai','AI 判断'],['action','操作'],['warning','需留意']]};
    },
    computed:{
      latest(){return this.info.runs[0];},
      live(){return this.status==='running';},
      sites(){return [...new Set(this.events.map(e=>e.platform).filter(Boolean))];},
      rows(){return this.events.filter(e=>(!this.site || e.platform===this.site) && (!this.kind || e.kind===this.kind)).reverse();},
      last(){return this.events.at(-1);},
      // Only the Today summary follows the latest run. Expanded entries stay pinned.
      refreshKey(){return this.compact ? [this.latest?.id,this.latest?.status,this.info.config.enabled].join('/') : this.run?.id;},
    },
    watch:{
      refreshKey(){this.reset();},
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
      clock,
      name(id){return this.info.choices.find(p=>p.id===id)?.name ?? ({boss:'BOSS直聘',liepin:'猎聘',zhaopin:'智联招聘','51job':'前程无忧'})[id] ?? '本地';},
      cancel(){
        clearTimeout(this.timer);
        this.generation++;
      },
      visibility(){
        this.cancel();
        if (!document.hidden && (this.compact || this.live || this.error || !this.loaded)) this.load();
      },
      reset(){
        this.cancel();
        this.events=[];
        this.loaded=this.error=false;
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
        if (document.hidden || this.paused || (!this.compact && !this.run?.id)) return;
        const version=++this.generation;
        clearTimeout(this.timer);
        const query=new URLSearchParams({after:String(this.last?.seq ?? 0)});
        if (!this.compact) query.set('run',this.run.id);
        try {
          const data=await window.JobTrailProfileRequest(null,'/automation/activity?'+query);
          if (this.generation!==version) return;
          this.loaded=true;
          if (!this.compact && data.runId!==this.run.id) {
            this.error=false;
            this.status=null;
            this.events=[];
            this.$emit('refresh');
            return;
          }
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
          const expected=this.compact ? this.latest : this.run;
          if ((expected?.id ?? null)!==data.runId || (expected?.status ?? null)!==data.status) {
            this.$emit('refresh');
          }
        } catch {
          if (this.generation!==version) return;
          this.error=true;
        }
        if (this.generation!==version || document.hidden || this.paused) return;
        if (this.error || this.live || (this.compact && this.info.config.enabled)) {
          this.timer=setTimeout(this.load,this.error?5000:this.live?1000:4000);
        }
      },
    },
    template:`
      <small v-if="compact" class="activity-now" role="status">
        <template v-if="error">　进度暂不可用，正在重连</template>
        <template v-else-if="live && last">　{{clock(last.at)}}　{{name(last.platform)}} · {{last.title}}</template>
      </small>
      <section v-else class="activity-panel" aria-label="运行日志">
        <header>
          <div class="activity-heading">
            <h3>运行日志</h3>
            <span v-if="live || paused || error" class="activity-state" :class="{live:live&&!paused&&!error}">{{ error?'重新连接中':paused?'刷新已暂停':'实时更新' }}</span>
            <span v-else-if="events.length" class="activity-state">{{events.length>=limit?'最近 ':''}}{{events.length}} 条</span>
          </div>
          <button v-if="live || paused" type="button" class="profile-link" @click="toggle">{{paused?'继续刷新':'暂停刷新'}}</button>
        </header>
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
        <p v-else-if="!error" class="activity-note">{{ !loaded ? '正在读取本次运行日志…' : events.length ? '没有符合筛选条件的日志。' : live ? '等待本轮第一条日志…' : '本次运行没有保留日志。' }}</p>
      </section>`,
  };
})();

(() => {
  const names = { jobs:'找岗位', progress:'查进展', messages:'消息', interviews:'面试' };
  const states = { running:'运行中', complete:'已完成', partial:'部分完成', failed:'未完成', stopped:'已停止' };
  const modes = [
    { id:'observe', name:'只看机会', hint:'找岗位、同步进展，不发送简历或消息。' },
    { id:'review', name:'半自动', hint:'在「今天」查看岗位和文案，逐条确认后发送。' },
    { id:'auto', name:'全自动', hint:'按已开启的任务自动投递、回复和跟进。' },
    { id:'custom', name:'自定义', hint:'按下方任务中勾选的项目执行。' },
  ];
  const panes = [
    { id:'plan', label:'计划设置', icon:'calendar-check' },
    { id:'runs', label:'最近运行', icon:'clock-3' },
    { id:'pace', label:'操作间隔', icon:'list-filter' },
  ];
  const previewRuns=3;
  const tasks = list => list.map(id => names[id]).join('、');
  const date = iso => new Date(iso).toLocaleString('zh-CN', { month:'numeric', day:'numeric', hour:'2-digit', minute:'2-digit', hour12:false });
  const SharedIntervals = {
    props:['pacing','busy'],
    emits:['updated','draft','saving'],
    data() { return { values:{}, original:{}, revision:null, error:'', notice:'' }; },
    computed:{
      rangeSummary() {
        const {pageSeconds,crossPlatformSeconds,sendSeconds,jitterSeconds}=this.values;
        if (!Object.entries(this.pacing.fields).every(([key,f])=>Number.isInteger(this.values[key]) &&
          this.values[key]>=f.min && this.values[key]<=f.max)) return '';
        const range=base=>(jitterSeconds ? base+'–'+(base+jitterSeconds) : base)+' 秒';
        return '同平台页面 '+range(pageSeconds)+' · 切换平台 '+range(crossPlatformSeconds)+' · 同平台发送 '+range(sendSeconds);
      },
      dirty() { return Object.keys(this.values).some(k=>this.values[k]!==this.original[k]); },
      stale() { return this.revision!==this.pacing.revision; },
    },
    watch:{
      pacing:{immediate:true,handler(value) {
        if (!this.dirty && (this.stale || !Object.keys(this.values).length)) this.load(value);
      }},
      dirty(value) { this.$emit('draft',value); },
    },
    methods:{
      load(pacing) {
        this.revision=pacing.revision;
        this.values={...pacing.values};
        this.original={...pacing.values};
        this.error=this.notice='';
      },
      defaults() {
        this.values=Object.fromEntries(Object.entries(this.pacing.fields).map(([k,f])=>[k,f.initial]));
        this.error=this.notice='';
      },
      async save() {
        if (this.busy || this.stale || !this.dirty) return;
        this.$emit('saving',true);
        this.error=this.notice='';
        try {
          const intervals={revision:this.revision,values:this.values};
          const result=await window.JobTrailProfileRequest({intervals},'/automation');
          this.load(result.pacing);
          this.$emit('updated',result);
          this.notice='已保存，手动和自动求职共用新间隔。';
        } catch (e) { this.error=e.message; }
        finally { this.$emit('saving',false); }
      },
    },
    template:`
      <form class="panel auto-intervals" @submit.prevent="save">
        <header>
          <div><h2>操作间隔</h2><p>手动与自动求职共用。每次在基础间隔上随机增加几秒，填 0 关闭随机加时。</p></div>
          <div class="auto-buttons">
            <button type="button" class="profile-link" :disabled="busy || stale" @click="defaults">恢复默认</button>
            <button class="button primary" :disabled="busy || !dirty || stale">保存间隔</button>
          </div>
        </header>
        <div class="interval-fields">
          <label v-for="(field,key) in pacing.fields" :key="key">
            <span>{{ field.label }}<small>{{field.min}}–{{field.max}} 秒</small></span>
            <input type="number" :min="field.min" :max="field.max" step="1" required :disabled="busy || stale"
              :aria-label="field.label+(key==='jitterSeconds'?'上限':'间隔')+'（秒）'" v-model.number="values[key]" @input="notice=error=''">秒
          </label>
        </div>
        <p v-if="rangeSummary" class="interval-preview">{{rangeSummary}}</p>
        <p v-if="stale" role="alert">间隔已在别处更新。<button type="button" class="profile-link" @click="load(pacing)">读取最新设置</button></p>
        <p v-else-if="error" class="error" role="alert">{{error}}</p>
        <p v-else-if="notice || dirty" role="status">{{notice || '间隔已修改，请点「保存间隔」。'}}</p>
      </form>`,
  };
  window.JobTrailAutomation = {
    components:{SharedIntervals},
    props: ['info','connected','active','loadError'],
    emits: ['updated','navigate','refresh','draft'],
    data() {
      return { form:null, pane:'plan', panes, openRunId:null, showAllRuns:false, previewRuns, intervalsDirty:false, busy:false, error:'', notice:'', original:'', revision:null, accountKey:'', states, names, modes,
        login:null, checkingLogin:false };
    },
    computed: {
      enabled() { return this.info?.config.enabled; },
      loginReady() { return !this.checkingLogin && this.login?.status==='ready'; },
      checkVisible() { return this.active && this.connected && this.pane==='plan'; },
      latest() { return this.info?.runs[0]; },
      running() { return this.latest?.status==='running'; },
      currentMode() { return modes.find(m=>m.id===this.form.mode) ?? modes.at(-1); },
      progressCount() {
        const {start,end,interval}=this.form.progress;
        if (!start || !end || start>end || !Number.isInteger(interval) || interval<this.info.limits.intervalMinutes || interval>1440) return 0;
        const minutes=value=>Number(value.slice(0,2))*60+Number(value.slice(3));
        return Math.floor((minutes(end)-minutes(start))/interval)+1;
      },
      planProblem() {
        const {jobs,progress,platforms,activeHours}=this.form;
        const {start,end}=activeHours;
        if (!platforms.length) return '请至少选择一个求职平台。';
        if (!jobs.enabled && !progress.enabled) return '请至少开启一项定时任务。';
        if (!start || !end || start>=end) return '允许访问的结束时间须晚于开始时间。';
        if (jobs.enabled && (jobs.times.some(t=>!t || t<start || t>end) || new Set(jobs.times).size!==jobs.times.length)) return '请在允许访问时段内设置不重复的找岗时间。';
        if (jobs.limit!=null && (!Number.isSafeInteger(jobs.limit) || jobs.limit<1)) return '每日投递上限须为正整数或留空。';
        if (!Number.isInteger(progress.interval) || progress.interval<this.info.limits.intervalMinutes || progress.interval>1440) return '检查间隔须为 '+this.info.limits.intervalMinutes+'–1440 分钟的整数。';
        if (progress.enabled && (!progress.start || !progress.end || progress.start>progress.end || progress.start<start || progress.end>end)) return '请将检查时段设在允许访问的时间内。';
        return '';
      },
      visibleRuns() { return this.showAllRuns ? this.info.runs : this.info.runs.slice(0,previewRuns); },
      pausedSites() { return (this.info?.sites || []).filter(site=>site.hold || site.outboundBlocked); },
      issues() { return (this.info?.issues || []).filter(row=>!this.pausedSites.some(site=>site.hold && site.platform===row.platform)); },
      hasDraft() { return Boolean(this.dirty || this.intervalsDirty); },
      dirty() { return this.form && this.original !== JSON.stringify(this.form); },
      stale() { return this.info && (this.accountKey !== this.info.accountKey || this.revision !== this.info.revision); },
      send() {
        const { jobs, progress } = this.form;
        return [jobs.enabled && jobs.apply && '投递简历',jobs.enabled && jobs.apply && jobs.greet && 'BOSS 首次开聊', progress.enabled && progress.reply && '回复 HR',
          progress.enabled && progress.followup && '跟进未回复的 HR'].filter(Boolean);
      },
      missing() {
        const list = this.form.jobs.enabled ? [...this.info.missing] : [];
        for (const item of this.info.choices) {
          if (!item.label && this.form.platforms.includes(item.id)) list.push(item.name + '账号');
        }
        return list;
      },
      next() {
        const next = this.info?.next;
        if (!next) return this.enabled ? '暂无可运行的平台或时段，请检查以下设置。' : '设置好时间和平台，开启后按计划运行。';
        return '下次 ' + date(next.at) + ' · ' + tasks(next.tasks);
      },
    },
    mounted() { if (this.checkVisible) this.checkLogin(); },
    watch: {
      checkVisible(visible) { if (visible) this.checkLogin(); },
      'form.platforms': {deep:true,handler(ids){ if (ids && !ids.includes('boss')) this.form.jobs.greet=false; }},
      info: { immediate:true, handler(value,previous) {
        if (!value) return;
        if (!previous && value.runs[0]?.status==='running') this.pane='runs';
        if (!this.dirty && this.stale) this.reset(value);
        const latest=value.runs[0];
        const index=value.runs.findIndex(run=>run.id===this.openRunId);
        if (index<0) this.openRunId=null;
        if (index>=previewRuns) this.showAllRuns=true;
        if (!this.openRunId && latest?.status==='running' && latest.id!==previous?.runs[0]?.id) {
          this.openRunId=latest.id;
        }
      } },
      hasDraft(value) { this.$emit('draft',value); },
      dirty(value) { if (value) this.notice=''; },
    },
    methods: {
      date, tasks,
      async checkLogin() {
        if (this.checkingLogin) return;
        this.checkingLogin=true;
        try {
          this.login=await window.JobTrailProfileRequest(null,'/automation/codex');
        } catch {
          this.login={status:'unknown',message:'暂时无法检查 Codex CLI，请重试。'};
        } finally { this.checkingLogin=false; }
      },
      showHistory() {
        this.pane='runs';
        this.openRunId=this.latest?.id ?? null;
      },
      goToPreview() {
        this.$refs.preview?.focus({preventScroll:true});
        this.$refs.preview?.scrollIntoView({block:'start'});
      },
      toggleRunList() {
        if (this.showAllRuns && this.info.runs.findIndex(r=>r.id===this.openRunId)>=previewRuns) this.openRunId=null;
        this.showAllRuns=!this.showAllRuns;
      },
      chooseMode(id) {
        this.form.mode=id;
        if (id==='custom') return;
        const auto=id==='auto';
        this.form.jobs.apply=auto;
        this.form.jobs.greet=false;
        this.form.progress.reply=auto;
        this.form.progress.followup=auto;
      },
      customize() {
        if (!this.form.jobs.apply) this.form.jobs.greet=false;
        const {jobs,progress}=this.form;
        this.form.mode=jobs.apply && progress.reply && progress.followup ? 'auto'
          : !jobs.apply && !progress.reply && !progress.followup ? 'observe' : 'custom';
      },
      name(id) { return this.info.choices.find(c => c.id === id)?.name ?? this.info.sites.find(s=>s.platform===id)?.name ?? id; },
      async resume(site) {
        if (this.busy) return;
        this.busy=true;
        this.error=this.notice='';
        try {
          const data=await window.JobTrailProfileRequest({revision:this.revision,resumePlatform:site.platform,heldAt:site.heldAt},'/automation');
          this.$emit('updated',data);
          this.notice=this.name(site.platform)+' 已解除暂停。';
        } catch (error) { this.error=error.message; }
        finally { this.busy=false; }
      },
      reset(value) {
        this.form = JSON.parse(JSON.stringify(value.config));
        this.form.platforms = this.form.platforms.filter(id => value.choices.some(c => c.id === id));
        this.original = JSON.stringify(this.form);
        this.revision = value.revision;
        this.accountKey = value.accountKey;
        this.error = this.notice = '';
      },
      addTime() {
        const times = this.form.jobs.times;
        const {start,end}=this.form.activeHours;
        for (let h = 1; h <= 24; h++) {
          const value = String(((Number(times.at(-1)?.slice(0,2)) || 0) + h) % 24).padStart(2,'0') + ':00';
          if (value>=start && value<=end && !times.includes(value)) { times.push(value); return; }
        }
        // A narrow window can fit more times within the same hour.
        for (let i=0;i<1440;i++) {
          const value=String(Math.floor(i/60)).padStart(2,'0')+':'+String(i%60).padStart(2,'0');
          if (value>=start && value<=end && !times.includes(value)) { times.push(value); return; }
        }
        this.error='请先调整允许访问的时段。';
      },
      async save(mode) {
        if (this.busy) return;
        this.busy = true;
        this.error = this.notice = '';
        try {
          const input = mode === 'pause' ? { revision:this.info.revision, pause:true }
            : { revision:this.revision, accountKey:this.accountKey, config:{ ...this.form, enabled:mode==='enable' } };
          const data = await window.JobTrailProfileRequest(input, '/automation');
          this.reset(data);
          this.$emit('updated', data);
          this.notice = mode === 'pause' ? '已暂停并保留计划设置。' : data.config.enabled ? '已保存，按新计划运行。' : '计划已保存，尚未开启。';
        } catch (e) { this.error = e.message; }
        finally { this.busy=false; }
      },
    },
    template: `
    <section class="auto-page">
      <div class="page-heading auto-heading">
        <div>
          <div class="auto-title">
            <h1>自动求职</h1>
            <span v-if="info" class="auto-status" :class="{on:enabled}">{{ enabled ? running ? '运行中' : '已开启' : info.revision ? '已暂停' : '未开启' }}</span>
            <button v-if="enabled" type="button" class="profile-link" :disabled="busy" @click="save('pause')">暂停自动求职</button>
            <button v-if="form && pane==='plan'" type="button" class="profile-link preview-action" @click="goToPreview">预览与保存<svg class="icon" aria-hidden="true"><use href="#i-chevron-right"/></svg></button>
          </div>
          <p v-if="info && running">{{ tasks(latest.tasks) }} · {{date(latest.startedAt)}} 开始
            <button v-if="pane!=='runs'" class="profile-link" @click="showHistory">查看实时日志</button>
          </p>
          <p v-else-if="info && !enabled && latest">上次运行 {{date(latest.startedAt)}} · {{states[latest.status]}}
            <button v-if="pane!=='runs'" class="profile-link" @click="showHistory">查看日志</button>
          </p>
          <p v-else-if="info">{{ next }}</p>
          <p v-if="enabled || info?.revision" class="auto-hint">暂停只影响这份计划。「暂停所有外发」保留计划和授权。若要永久撤销，还需在<button type="button" class="profile-link" @click="$emit('navigate','preferences')">求职偏好</button>关闭手动搜岗直投，停用其他求职外发任务，并撤销单独授予的代投、回复和跟进权限。</p>
        </div>
        <div v-if="info" class="auto-nav" role="group" aria-label="自动求职页面">
          <button v-for="item in panes" :key="item.id" type="button" :aria-pressed="pane===item.id" @click="pane=item.id">
            <svg class="icon" aria-hidden="true"><use :href="'#i-'+item.icon"/></svg>{{item.label}}
            <i v-if="item.id==='plan' && dirty || item.id==='pace' && intervalsDirty" aria-label="有未保存的更改"></i>
          </button>
        </div>
      </div>
      <p v-if="!connected" class="status-line">请打开本机看板设置自动求职。</p>
      <p v-else-if="loadError" role="alert" class="status-line error">{{ loadError }} <button class="profile-link" @click="$emit('refresh')">重试</button></p>
      <p v-else-if="!info" class="empty">正在读取计划…</p>
      <template v-if="info && form">
        <section v-show="pane==='runs'" class="panel auto-log" aria-label="最近运行">
          <header>
            <h2>最近运行</h2>
            <button v-if="info.runs.length>previewRuns" type="button" class="profile-link" :aria-expanded="showAllRuns" @click="toggleRunList">
              {{ showAllRuns ? '只看最近 '+previewRuns+' 次' : '查看全部 '+info.runs.length+' 次' }}
            </button>
          </header>
          <p v-if="enabled && info.worker">后台服务{{ info.worker.online?'运行中':'正在启动或离线' }}　{{info.worker.error}}</p>
          <p v-for="t in info.queue" :key="t.platform+t.task">{{name(t.platform)}} · {{ names[t.task] }}　预计 {{date(t.after)}} {{ t.attempt ? '补查' : '执行' }}</p>
          <p v-if="!info.runs.length">首次运行后，展开任务可查看运行日志、AI 判断摘要和平台结果。</p>
          <article v-for="run in visibleRuns" :key="run.id" class="run-entry">
            <button type="button" class="run-toggle" :aria-expanded="openRunId===run.id" :aria-controls="'run-'+run.id"
              @click="openRunId=openRunId===run.id ? null : run.id">
              <time :datetime="run.startedAt">{{ date(run.startedAt) }}</time>
              <strong>{{ run.attempt ? '补查 · ' : '' }}{{ tasks(run.tasks) }}</strong>
              <span class="run-state" :class="'run-'+run.status">{{ states[run.status] }}</span>
              <span class="run-link">{{openRunId===run.id ? '收起日志' : '查看日志'}}</span>
            </button>
            <div :id="'run-'+run.id" v-show="openRunId===run.id" class="run-content">
              <activity-panel v-if="connected && active && pane==='runs' && openRunId===run.id" :info="info" :run="run" @refresh="$emit('refresh')"></activity-panel>
              <div v-if="run.quickChecks || run.usage?.length || run.sent || run.pending || run.results?.length" class="run-results">
                <h3>平台结果与用量</h3>
                <p v-if="run.quickChecks">{{run.quickChecks}} 个平台由本地脚本检查</p>
                <p v-if="run.sent || run.pending">已核实发送 {{run.sent}} 次 · 待核实 {{run.pending}} 次</p>
                <p v-for="meter in run.usage" :key="meter.platform">{{ name(meter.platform) }} · 页面操作 {{ meter.pages }} 次 · 尝试发送 {{ meter.sends }} 次</p>
                <p v-for="r in run.results" :key="r.platform+r.scope">{{ name(r.platform) }} · {{ names[r.scope] }}　{{ r.reason || states[r.status] }}</p>
              </div>
            </div>
          </article>
        </section>
        <div v-if="issues.length || info.changed.length || pausedSites.length" class="auto-warning" role="status">
          <p v-if="info.changed.length">账号或偏好已变更，请核对平台后重新保存。</p>
          <p v-for="site in pausedSites" :key="site.platform">{{ name(site.platform) }}
            <span v-if="site.hold"> · {{ site.reason }}</span>
            <span v-if="site.resumeAfter && !site.canResume"> · 最早 {{ date(site.resumeAfter) }} 可恢复</span>
            <button class="profile-link" v-if="site.canResume" :disabled="stale || busy" @click="resume(site)">已处理，恢复此平台</button>
            <span v-if="site.outboundBlocked"> · {{ site.pendingAttempts }} 笔外发结果待核实，已暂停新外发。请核对原岗位或会话的回执。</span>
          </p>
          <p v-for="issue in issues" :key="issue.platform+issue.scope">{{ name(issue.platform) }} · {{ names[issue.scope] }}　{{ issue.reason }}</p>
        </div>
        <div v-if="stale" class="status-line">账号或计划已更新。<button class="profile-link" @click="reset(info)">读取最新设置</button></div>
        <p v-if="pane!=='plan' && error" role="status" class="status-line error">{{error}}</p>
        <div v-show="pane==='pace'">
          <shared-intervals v-if="info.pacing" :pacing="info.pacing" :busy="busy" @draft="intervalsDirty=$event"
            @saving="busy=$event" @updated="$emit('updated',$event)"></shared-intervals>
          <section class="panel auto-usage">
            <h2>访问限制与今日用量</h2>
            <p>同一平台两轮至少间隔 {{info.limits.intervalMinutes}} 分钟。登录失效、需要验证或平台限流时，自动暂停该平台。</p>
            <p>今日用量只做统计。手动和自动共用操作间隔，自动求职每个平台每轮最多尝试发送 {{info.limits.sendsPerRun}} 次。计划与账号设置的每日额度仍有效。</p>
            <table v-if="info.sites.length" aria-label="查看访问限制与今日用量">
              <thead><tr><th>平台</th><th>运行轮次</th><th>页面操作</th><th>发送尝试</th></tr></thead>
              <tbody><tr v-for="site in info.sites" :key="site.platform"><th>{{name(site.platform)}}</th><td>{{site.rounds}}</td><td>{{site.pages}}</td><td>{{site.sends}}</td></tr></tbody>
            </table>
          </section>
        </div>
        <fieldset v-show="pane==='plan'" :disabled="busy || stale" class="auto-form" aria-label="计划设置">
          <span hidden id="auto-days-label">重复日期</span>
          <span hidden id="auto-start-label">开始时间</span>
          <span hidden id="auto-end-label">结束时间</span>
          <div class="auto-main">
            <section class="panel auto-basics">
              <header><h2>基本设置</h2>
                <button type="button" class="profile-link" @click="$emit('navigate','preferences')">修改求职偏好<svg class="icon" aria-hidden="true"><use href="#i-chevron-right"/></svg></button>
              </header>
              <div class="plan-field">
                <span id="auto-mode-label">求职模式</span>
                <div>
                  <div class="auto-modes" role="radiogroup" aria-labelledby="auto-mode-label">
                    <label v-for="m in modes" :key="m.id" :class="{chosen:form.mode===m.id}">
                      <input type="radio" name="auto-mode" :aria-label="m.name" :value="m.id" :checked="form.mode===m.id" @change="chooseMode(m.id)">{{m.name}}
                    </label>
                  </div>
                  <p class="auto-hint">{{currentMode.hint}}</p>
                </div>
              </div>
              <div class="plan-field">
                <span id="auto-platform-label">求职平台</span>
                <div class="auto-platforms" role="group" aria-labelledby="auto-platform-label">
                  <label v-for="p in info.choices" :key="p.id" :title="p.label || '账号待核对'">
                    <input type="checkbox" v-model="form.platforms" :value="p.id">{{ p.name }}<small v-if="!p.label">待核对</small><small v-else-if="info.changed.includes(p.id)">现为 {{ p.label }}</small><small v-else>{{ p.label }}</small>
                  </label>
                  <span v-if="!info.choices.length" class="auto-tip">请先在求职偏好中选择平台。</span>
                </div>
              </div>
              <div class="plan-field">
                <span id="allowed-hours">允许访问</span>
                <div class="auto-inline">
                  <div class="auto-range">
                    <input type="time" aria-labelledby="allowed-hours auto-start-label" v-model="form.activeHours.start"> 至
                    <input type="time" aria-labelledby="allowed-hours auto-end-label" v-model="form.activeHours.end">
                  </div>
                  <span class="muted">所有任务都在此时段内运行</span>
                </div>
              </div>
            </section>
            <section class="panel auto-schedule">
              <header><h2>定时任务</h2><span class="muted">按本机时间运行</span></header>
              <div class="auto-task" v-for="key in ['jobs','progress']" :key="key">
                <header>
                  <h3><svg class="icon" aria-hidden="true"><use :href="key==='jobs'?'#i-briefcase-business':'#i-messages-square'"/></svg>{{names[key]}}</h3>
                  <span class="auto-task-state">{{form[key].enabled?'已开启':'已关闭'}}</span>
                  <button type="button" role="switch" :aria-checked="form[key].enabled" :aria-label="names[key]" class="auto-switch" @click="form[key].enabled=!form[key].enabled"><i></i></button>
                </header>
                <template v-if="form[key].enabled">
                  <div class="plan-field">
                    <span :id="'schedule-'+key">{{key==='jobs'?'找岗时间':'检查时段'}}</span>
                    <div class="auto-inline">
                      <select :aria-labelledby="'schedule-'+key+' auto-days-label'" v-model="form[key].days">
                        <option value="weekdays">周一至周五</option><option value="daily">每天</option>
                      </select>
                      <template v-if="key==='jobs'">
                        <div v-for="(_,i) in form.jobs.times" :key="i" class="auto-time">
                          <span hidden :id="'job-slot-'+i">{{i+1}}</span>
                          <input type="time" :aria-labelledby="'schedule-jobs job-slot-'+i" v-model="form.jobs.times[i]">
                          <button type="button" v-if="form.jobs.times.length>1" :aria-label="'删除时间 '+(i+1)" @click="form.jobs.times.splice(i,1)">×</button>
                        </div>
                        <button type="button" class="profile-link" v-if="form.jobs.times.length<24" @click="addTime">＋ 添加时间</button>
                      </template>
                      <div v-else class="auto-range">
                        <input type="time" aria-labelledby="schedule-progress auto-start-label" v-model="form.progress.start"> 至
                        <input type="time" aria-labelledby="schedule-progress auto-end-label" v-model="form.progress.end">
                      </div>
                    </div>
                  </div>
                  <template v-if="key==='jobs'">
                    <div class="plan-field" v-if="form.mode!=='review'">
                      <span>投递方式</span>
                      <div class="auto-options">
                        <label><input type="checkbox" v-model="form.jobs.apply" @change="customize">自动投递符合条件的岗位</label>
                        <label v-if="form.jobs.apply && form.platforms.includes('boss')"><input type="checkbox" v-model="form.jobs.greet">BOSS 无历史会话时允许首次开聊</label>
                      </div>
                    </div>
                    <div class="plan-field" v-if="form.jobs.apply || form.mode==='review'">
                      <span>每日上限</span>
                      <div class="auto-inline">
                        <label><input type="number" aria-label="每天投递上限" :value="form.jobs.limit" placeholder="不限" min="1"
                          @input="form.jobs.limit=$event.target.value || $event.target.validity.badInput ? $event.target.valueAsNumber : null"> 次</label>
                        <span class="muted">留空不限，所有平台{{form.jobs.greet || form.mode==='review' ? '投递和首次开聊' : '投递'}}合计</span>
                      </div>
                    </div>
                  </template>
                  <template v-else>
                    <div class="plan-field">
                      <span>检查频率</span>
                      <div class="auto-inline">
                        <label>每 <input aria-label="检查间隔" type="number" v-model.number="form.progress.interval" :min="info.limits.intervalMinutes" max="1440"> 分钟一次</label>
                        <span class="muted">{{progressCount===1?'此时段只检查一次':'最短 '+info.limits.intervalMinutes+' 分钟'}}</span>
                      </div>
                    </div>
                    <div class="plan-field">
                      <span>同步处理</span>
                      <div>
                        <div class="auto-options">
                          <label><input type="checkbox" v-model="form.progress.interviews">登记已确认的面试</label>
                          <label v-if="form.mode!=='review'"><input type="checkbox" v-model="form.progress.reply" @change="customize">自动回复 HR 来信</label>
                          <label v-if="form.mode!=='review'"><input type="checkbox" v-model="form.progress.followup" @change="customize">跟进未回复的 HR</label>
                        </div>
                        <p v-if="form.progress.followup" class="auto-hint">同一会话间隔 {{info.followupDays}} 天，最多跟进 {{info.maxFollowups}} 次。</p>
                      </div>
                    </div>
                  </template>
                </template>
              </div>
            </section>
          </div>
          <aside class="panel auto-commit" aria-label="计划预览" ref="preview" tabindex="-1">
            <header><h2>计划预览</h2><span v-if="dirty" class="auto-tip">尚未保存</span></header>
            <dl class="auto-preview">
              <div><dt>求职模式</dt><dd>{{currentMode.name}}</dd></div>
              <div><dt>求职平台</dt><dd>{{form.platforms.length?form.platforms.length+' 个平台':'未选择'}}</dd></div>
              <div v-for="key in ['jobs','progress']" :key="key">
                <dt>{{names[key]}}</dt>
                <dd v-if="!form[key].enabled" class="muted">已关闭</dd>
                <dd v-else>{{form[key].days==='daily'?'每天':'周一至周五'}}
                  <template v-if="key==='jobs'">{{' '+form.jobs.times.slice().sort().join('、')}}</template>
                  <template v-else-if="progressCount===1">{{' '+form.progress.start}} · 1 次</template>
                  <template v-else-if="progressCount">{{' '+form.progress.start+'–'+form.progress.end}}<br>每 {{form.progress.interval}} 分钟 · 共 {{progressCount}} 次</template>
                  <template v-else> · 待调整</template>
                </dd>
              </div>
            </dl>
            <div class="auto-scope">
              <h3>{{form.mode==='review'?'发送前确认':'自动发送'}}</h3>
              <p v-if="info.outbound?.paused" class="auto-tip">外发已暂停。修改计划不会恢复外发。</p>
              <p v-else-if="form.mode==='review'">在「今天」逐条确认后才会发送。</p>
              <p v-else-if="send.length">{{enabled && !dirty?'已授权':enabled?'保存后':'开启后'}}{{send.join('、')}}。</p>
              <p v-else>只同步和保存，不会发送简历或消息。</p>
              <template v-if="form.jobs.enabled && (form.jobs.apply || form.mode==='review')">
                <p v-for="limit in (info.applicationLimits || []).filter(item=>form.platforms.includes(item.platform))"
                  :key="limit.platform" class="auto-tip">{{limit.name}} 投递和首次开聊还受账号授权限制。{{limit.summary}}</p>
              </template>
            </div>
            <label v-if="info.supportsLogin" class="auto-login"><input type="checkbox" v-model="form.startAtLogin">登录系统后自动恢复</label>
            <p class="auto-hint">可关闭看板，请保持电脑唤醒。<template v-if="!form.startAtLogin">重启后需打开一次看板。</template>后台使用本机 Codex CLI 当前账号的额度。</p>
            <div class="auto-auth auto-hint">
              <span role="status" :class="{'auto-warning':login && !checkingLogin && !loginReady}">{{checkingLogin || !login ? '正在检查 Codex CLI 登录状态…' : login.message}}</span>
              <button type="button" class="profile-link" :disabled="checkingLogin || busy" @click="checkLogin">重新检查</button>
            </div>
            <p v-if="planProblem || missing.length" class="auto-tip" role="status">{{planProblem || '开启前请补充或核对'+missing.join('、')+'。'}}</p>
            <p v-if="error || notice" role="status" class="status-line" :class="{error:!!error}">{{ error || notice }}</p>
            <div class="auto-buttons">
              <button type="button" v-if="!enabled" class="button" :disabled="!!planProblem" @click="save('draft')">仅保存</button>
              <button type="button" class="button primary" :disabled="!loginReady || !!planProblem || missing.length>0 || (enabled && !dirty && !info.changed.length)" @click="save('enable')">{{ enabled ? '保存更改' : '保存并开启' }}</button>
            </div>
          </aside>
        </fieldset>
      </template>
    </section>`,
  };
})();

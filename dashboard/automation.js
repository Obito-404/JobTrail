(() => {
  const names = { jobs:'找岗位', progress:'查进展', messages:'消息', interviews:'面试' };
  const states = { running:'运行中', complete:'已完成', partial:'部分完成', failed:'未完成', stopped:'已停止' };
  const modes = [
    { id:'observe', name:'只看机会', hint:'找岗位、同步进展，不发送' },
    { id:'review', name:'半自动', hint:'先看岗位与文案，逐条确认' },
    { id:'auto', name:'全自动', hint:'按偏好投递、回复和跟进' },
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
            <button class="button" :disabled="busy || !dirty || stale">保存间隔</button>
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
      return { form:null, openRunId:null, showAllRuns:false, previewRuns, intervalsDirty:false, busy:false, error:'', notice:'', original:'', revision:null, accountKey:'', states, names, modes };
    },
    computed: {
      enabled() { return this.info?.config.enabled; },
      visibleRuns() { return this.showAllRuns ? this.info.runs : this.info.runs.slice(0,previewRuns); },
      pausedSites() { return (this.info?.sites || []).filter(site=>site.hold || site.exhausted); },
      issues() { return (this.info?.issues || []).filter(row=>!this.pausedSites.some(site=>site.platform===row.platform)); },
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
        if (!this.info.cliAvailable) list.push('本机 Codex CLI');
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
    watch: {
      'form.platforms': {deep:true,handler(ids){ if (ids && !ids.includes('boss')) this.form.jobs.greet=false; }},
      info: { immediate:true, handler(value,previous) {
        if (!value) return;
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
      toggleRunList() {
        if (this.showAllRuns && this.info.runs.findIndex(r=>r.id===this.openRunId)>=previewRuns) this.openRunId=null;
        this.showAllRuns=!this.showAllRuns;
      },
      chooseMode(id) {
        this.form.mode=id;
        const auto=id==='auto';
        this.form.jobs.apply=auto;
        this.form.jobs.greet=false;
        this.form.progress.reply=auto;
        this.form.progress.followup=auto;
      },
      customize() {
        if (!this.form.jobs.apply) this.form.jobs.greet=false;
        this.form.mode='custom';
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
        for (let h = 1; h <= 24; h++) {
          const value = String(((Number(times.at(-1)?.slice(0,2)) || 0) + h) % 24).padStart(2,'0') + ':00';
          if (!times.includes(value)) { times.push(value); return; }
        }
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
          this.notice = mode === 'pause' ? '已暂停，保留原计划。' : data.config.enabled ? '已保存，按新计划运行。' : '计划已保存，尚未开启。';
        } catch (e) { this.error = e.message; }
        finally { this.busy=false; }
      },
    },
    template: `
    <section class="auto-page">
      <div class="page-heading">
        <div><h1>自动求职 <span v-if="info" class="auto-status" :class="{on:enabled}">{{ enabled ? info.runs[0]?.status==='running' ? '运行中' : '已开启' : info.revision ? '已暂停' : '未开启' }}</span></h1>
          <p v-if="info">{{ next }}</p>
        </div>
        <button v-if="enabled" class="button" :disabled="busy" @click="save('pause')">暂停自动求职</button>
      </div>
      <p v-if="!connected" class="status-line">请打开本机看板设置自动求职。</p>
      <p v-else-if="loadError" role="alert" class="status-line error">{{ loadError }} <button class="profile-link" @click="$emit('refresh')">重试</button></p>
      <p v-else-if="!info" class="empty">正在读取计划…</p>
      <template v-if="info && form">
        <section class="panel auto-log" aria-label="最近运行">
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
              <activity-panel v-if="connected && active && openRunId===run.id" :info="info" :run="run" @refresh="$emit('refresh')"></activity-panel>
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
          <p v-for="site in pausedSites" :key="site.platform">{{ name(site.platform) }} · {{ site.reason || '今日访问已达上限，明天按计划继续' }}
            <span v-if="site.resumeAfter && !site.canResume"> · 最早 {{ date(site.resumeAfter) }} 可恢复</span>
            <button class="profile-link" v-if="site.canResume" :disabled="stale || busy" @click="resume(site)">已处理，恢复此平台</button>
          </p>
          <p v-for="issue in issues" :key="issue.platform+issue.scope">{{ name(issue.platform) }} · {{ names[issue.scope] }}　{{ issue.reason }}</p>
        </div>
        <div v-if="stale" class="status-line">账号或计划已更新。<button class="profile-link" @click="reset(info)">读取最新设置</button></div>
        <shared-intervals v-if="info.pacing" :pacing="info.pacing" :busy="busy" @draft="intervalsDirty=$event"
          @saving="busy=$event" @updated="$emit('updated',$event)"></shared-intervals>
        <fieldset :disabled="busy || stale" class="auto-form">
          <div class="auto-modes" role="group" aria-label="求职模式">
            <button type="button" v-for="m in modes" :key="m.id" class="panel" :aria-pressed="form.mode===m.id" @click="chooseMode(m.id)">
              <b>{{ m.name }}</b><span>{{ m.hint }}</span>
            </button>
          </div>
          <p v-if="form.mode==='custom'" class="muted">正在使用下方自定义的发送选项。</p>
          <div class="panel auto-platforms">
            <h2>求职平台</h2>
            <label v-for="p in info.choices" :key="p.id" :title="p.label || '账号待核对'">
              <input type="checkbox" v-model="form.platforms" :value="p.id">{{ p.name }}<small v-if="!p.label">待核对</small><small v-else-if="info.changed.includes(p.id)">现为 {{ p.label }}</small>
            </label>
            <button class="profile-link" @click="$emit('navigate','preferences')">修改偏好</button>
          </div>
          <section class="panel auto-hours">
            <div class="auto-row"><h2>允许访问</h2>
              <input type="time" aria-label="允许访问开始时间" v-model="form.activeHours.start"> 至
              <input type="time" aria-label="允许访问结束时间" v-model="form.activeHours.end">
              <span class="auto-zone">本机时间</span>
            </div>
            <p>每个平台两轮至少间隔 {{ info.limits.intervalMinutes }} 分钟。到点停止，遇到登录失效、验证或限流会暂停该平台。</p>
            <details><summary>查看访问限制与今日用量</summary>
              <p>手动和自动共用每日页面与发送额度。自动求职每轮最多 {{ info.limits.pagesPerRun }} 次页面操作、{{ info.limits.sendsPerRun }} 次发送。投递、开聊、回复和跟进共用发送额度，按尝试计数。</p>
              <p v-for="site in info.sites" :key="site.platform">{{ name(site.platform) }}　{{ site.rounds }}/{{ info.limits.roundsPerDay }} 轮 · 页面 {{ site.pages }}/{{ info.limits.pagesPerDay }} · 发送 {{ site.sends }}/{{ info.limits.sendsPerDay }}</p>
            </details>
          </section>
          <div class="auto-columns">
            <section class="panel auto-task" v-for="key in ['jobs','progress']" :key="key">
              <header>
                <h2>{{ key==='jobs' ? '找岗位' : '查进展' }}</h2>
                <button role="switch" :aria-checked="form[key].enabled" :aria-label="names[key]" class="auto-switch" @click="form[key].enabled=!form[key].enabled"><i></i></button>
              </header>
              <p>{{ key==='jobs' ? '按最新简历和偏好筛选，跳过已投递或已沟通的岗位。' : '同步投递状态、聊天记录和新来信。' }}</p>
              <template v-if="form[key].enabled">
                <div class="auto-row"><span>重复</span>
                  <select :aria-label="names[key]+'重复日期'" v-model="form[key].days">
                    <option value="weekdays">周一至周五</option><option value="daily">每天</option>
                  </select>
                </div>
                <template v-if="key==='jobs'">
                  <div class="auto-row"><span>时间</span>
                    <div class="auto-times">
                      <div v-for="(_,i) in form.jobs.times" :key="i">
                        <input type="time" :aria-label="'找岗时间 '+(i+1)" v-model="form.jobs.times[i]">
                        <button v-if="form.jobs.times.length>1" :aria-label="'删除时间 '+(i+1)" @click="form.jobs.times.splice(i,1)">×</button>
                      </div>
                      <button class="profile-link" v-if="form.jobs.times.length<24" @click="addTime">＋ 添加时间</button>
                    </div>
                  </div>
                  <div class="auto-options">
                    <label v-if="form.mode!=='review'"><input type="checkbox" v-model="form.jobs.apply" @change="customize">自动投递符合条件的岗位</label>
                    <label v-if="form.jobs.apply && form.platforms.includes('boss')"><input type="checkbox" v-model="form.jobs.greet">BOSS 无历史会话时允许首次开聊</label>
                    <label v-if="form.jobs.apply || form.mode==='review'">每天合计最多 <input type="number" aria-label="每天投递上限" v-model.number="form.jobs.limit" min="1"> 次</label>
                    <p>{{ form.mode==='review' ? '在「今天」查看推荐理由，确认后才投递或开聊。' : form.jobs.apply ? form.jobs.greet ? '正式投递和首次开聊共用额度。' : '仅通过正式申请入口投递。' : '只找岗位并保存筛选结果。' }}</p>
                  </div>
                </template>
                <template v-else>
                  <div class="auto-row"><span>时段</span>
                    <input type="time" aria-label="开始时间" v-model="form.progress.start"> 至
                    <input type="time" aria-label="结束时间" v-model="form.progress.end">
                  </div>
                  <div class="auto-row"><span>频率</span>每 <input aria-label="检查间隔" type="number" v-model.number="form.progress.interval" :min="info.limits.intervalMinutes" max="1440"> 分钟一次</div>
                  <div class="auto-options">
                    <label><input type="checkbox" v-model="form.progress.interviews">登记已确认的面试</label>
                    <p v-if="form.mode==='review'">回复和跟进文案先保存在「今天」，由你确认。</p>
                    <label v-if="form.mode!=='review'"><input type="checkbox" v-model="form.progress.reply" @change="customize">自动回复 HR 来信</label>
                    <label v-if="form.mode!=='review'"><input type="checkbox" v-model="form.progress.followup" @change="customize">跟进未回复的 HR</label>
                    <p v-if="form.progress.followup">按偏好间隔 {{ info.followupDays }} 天，最多 {{ info.maxFollowups }} 次。</p>
                  </div>
                </template>
              </template>
              <p v-else class="auto-disabled">已关闭，保留时间和选项。</p>
            </section>
          </div>
          <div class="panel auto-commit">
            <div>
              <strong>{{ form.mode==='review' ? '仅发送你逐条确认的内容。' : send.length ? (enabled && !dirty ? '已授权' : '保存并启用后授权') + '在所选账号自动' + send.join('、') : '只同步和保存，不会发送简历或消息。' }}</strong>
              <p>按本机时间运行，会使用 Codex 额度。可关闭网页，请保持电脑唤醒。</p>
              <label v-if="info.supportsLogin" class="auto-login"><input type="checkbox" v-model="form.startAtLogin">登录 Windows 后自动恢复</label>
              <p v-if="!form.startAtLogin">重启后打开一次本地看板即可恢复。</p>
              <p v-if="missing.length" class="auto-tip">开启前请补充或核对{{ missing.join('、') }}。</p>
            </div>
            <div class="auto-buttons">
              <button v-if="!enabled" class="button" @click="save('draft')">仅保存</button>
              <button class="button primary" :disabled="missing.length>0 || (enabled && !dirty && !info.changed.length)" @click="save('enable')">{{ enabled ? '保存更改' : '保存并开启' }}</button>
            </div>
          </div>
        </fieldset>
        <p v-if="error || notice" role="status" class="status-line" :class="{error:!!error}">{{ error || notice }}</p>
      </template>
    </section>`,
  };
})();

(() => {
  'use strict';
  const results = { eligible: '通过初筛', review: '待核实', excluded: '已排除' };
  const assessments = { matched: '符合条件', review: '待核实', excluded: '已排除', already: '此前已处理', unassessed: '尚未评估', eligible: '通过初筛' };
  const applicationLabels = { applied: '已投递', resumeSent: '已发简历', contactOnly: '仅沟通',
    pending: '提交待核实', failed: '投递失败', skipped: '已跳过', already: '此前已处理', unprocessed: '计划内未处理' };
  const levels = { high: '高度匹配', medium: '部分匹配', low: '匹配度低' };
  const filters = () => ({ query: '', city:'', platform: '', untracked: false, nearest: false,
    dateFrom: '', dateTo: '', dateSource: 'search', applicationFilter: '', reviewCategory: '', limit: 20 });
  const sent = status => ['applied', 'resumeSent'].includes(status);
  const pending = status => ['pending', 'failed', 'unprocessed'].includes(status);
  const dayInRange = (date, from, to) => (!from || date >= from) && (!to || date <= to);
  const byDate = (a,b) => a.date.localeCompare(b.date);
  const priorDay = date => date ? new Date(Date.parse(date) - 86400000).toISOString().slice(0, 10) : '';
  const reviewLabels = job => job.reviewCategories?.length ? job.reviewCategories : ['其他'];

  function currentAssessment(job, lastSearch) {
    if (lastSearch?.status === 'already') return lastSearch;
    if (job.status === 'excluded' || job.status === 'review') return { status: job.status, reason: job.reasons?.join('、'), reviewCategories: job.reviewCategories };
    if (job.matchStale && lastSearch?.status === 'matched') return { status: 'unassessed', reason: '当前简历或偏好已更新，匹配待重新核对' };
    if (lastSearch && lastSearch.initial === job.status) return lastSearch;
    if (job.eligible && ['high', 'medium'].includes(job.match)) return { status: 'matched', reason: job.matchReason };
    return { status: 'unassessed', reason: job.reasons?.join('、') };
  }

  function currentApplication(job) {
    const history = job.applicationHistory ?? [];
    const confirmed = history.filter(row => sent(row.status)).at(-1);
    if (confirmed) return confirmed;
    if (sent(job.applicationState)) return { status: job.applicationState };
    const latest = history.at(-1);
    if (latest) return latest;
    return job.applicationState ? { status: job.applicationState } : null;
  }

  function notAppliedReason(job, assessment, application) {
    if (sent(application?.status)) return '';
    if (application) return application.reason || ({ contactOnly: '已建立沟通，简历待发', pending: '平台回执待确认',
      failed: '平台提交未成功', skipped: '投递时已跳过', already: '此前已有处理记录', unprocessed: '已列入投递计划，尚未操作' })[application.status];
    if (assessment.status === 'excluded') return '筛选排除';
    if (assessment.status === 'already') return assessment.reason || '此前已有处理记录';
    if (assessment.status === 'review') return '等待条件核实';
    if (assessment.status === 'unassessed') return '等待简历匹配分析';
    if (job.platformContactHint) return '平台显示已有沟通，既往发简历情况待核实';
    return job.tracked ? '已有跟踪记录，实际投递待核实' : '尚未选择投递';
  }

  function applicationMatches(filter, application) {
    if (filter === 'sent') return sent(application?.status);
    if (filter === 'notSent') return !sent(application?.status);
    if (filter === 'pending') return pending(application?.status);
    return !filter || application?.status === filter;
  }

  function datedJobs(jobs, options) {
    const { dateFrom, dateTo, dateSource, applicationFilter } = options;
    const limited = Boolean(dateFrom || dateTo);
    if (dateFrom && dateTo && dateFrom > dateTo) return [];
    return jobs.flatMap(job => {
      const searches = [...(job.searchHistory ?? [])].sort(byDate);
      const applications = [...(job.applicationHistory ?? [])].sort(byDate);
      const datedSearches = searches.filter(row => dayInRange(row.date, dateFrom, dateTo));
      const datedApplications = applications.filter(row => dayInRange(row.date, dateFrom, dateTo));
      if (limited && (dateSource === 'application' ? !datedApplications.length : !datedSearches.length)) return [];
      if (!limited && job.activityOnly && dateSource !== 'application') return [];
      const observation = (limited ? datedSearches : searches).at(-1);
      const assessment = limited && observation ? observation : currentAssessment(job, observation);
      let application = currentApplication(job);
      if (dateSource === 'application') {
        const matching = datedApplications.filter(row => applicationMatches(applicationFilter, row));
        if (!matching.length) return [];
        application = matching.at(-1);
      } else if (!applicationMatches(applicationFilter, application)) return [];
      const prior = sent(application?.status) && observation && application.date && application.date < observation.date;
      const later = sent(application?.status) && observation && application.date && application.date > observation.date;
      const otherReasons = (assessment.screenReasons ?? []).filter(reason => reason !== assessment.reason);
      const currentMatch = assessment.status !== 'already' && (!limited || !observation || job.matchDate === observation.date);
      const fitReason = assessment.matchReason || (currentMatch ? job.matchReason : null);
      const matchGaps = (currentMatch ? job.matchGaps ?? [] : []).filter(reason => reason !== assessment.reason && reason !== fitReason && !otherReasons.includes(reason));
      return [{ ...job, tracked: job.tracked || assessment.status === 'already', observation, assessment, application, prior, later, otherReasons, fitReason, matchGaps, currentMatch,
        reviewCategories: assessment.status === 'review' ? assessment.reviewCategories ?? [] : [],
        initialStatus: limited && observation ? observation.initial : job.status,
        notAppliedReason: notAppliedReason(job, assessment, application) }];
    });
  }

  window.JobTrailJobDates = { datedJobs };
  window.JobTrailSelection = {
    props: {
      jobs: Array, platforms: Object, connected: Boolean, busy: Boolean, temporary: Boolean,
      initial: { type: String, default: 'eligible' },
      context: { type: Object, default: () => ({}) }, today: String,
    },
    emits: ['change', 'profile', 'interview','track','applied'],
    data() { return { ...filters(), ...this.context, scope: this.initial, results, levels, assessments, applicationLabels }; },
    computed: {
      yesterday() { return priorDay(this.today); },
      dateLimited() { return Boolean(this.dateFrom || this.dateTo); },
      validDateRange() { return !this.dateFrom || !this.dateTo || this.dateFrom <= this.dateTo; },
      groups() {
        const query = this.query.trim().toLowerCase();
        const items = (this.temporary ? this.jobs : datedJobs(this.jobs, this)).filter(job =>
          (!this.city || job.city === this.city) && (!this.platform || job.platform === this.platform) && (!this.untracked || !job.tracked)
          && (!query || [job.company, job.title, job.city].join(' ').toLowerCase().includes(query)));
        const selected = items.filter(job => this.dateLimited || job.inScope);
        return {
          eligible: selected.filter(j => this.temporary ? j.eligible : j.initialStatus === 'eligible'),
          matched: selected.filter(j => j.assessment?.status === 'matched'),
          review: selected.filter(j => (j.assessment?.status ?? j.status) === 'review'),
          excluded: selected.filter(j => (j.assessment?.status ?? j.status) === 'excluded'),
          already: selected.filter(j => j.assessment?.status === 'already'),
          unassessed: selected.filter(j => j.assessment?.status === 'unassessed'),
          matches: items.filter(j => j.newMatched), all: items,
          favorites: items.filter(j => j.favoriteAt).sort((a,b) => b.favoriteAt.localeCompare(a.favoriteAt)),
          blocked: items.filter(j => j.blocked),
        };
      },
      tabs() {
        if (this.temporary) return results;
        return { all: '全部岗位', matched: '符合条件', review: '待核实', excluded: '已排除',
          ...(this.groups.already.length || this.scope === 'already' ? { already: '此前已处理' } : {}),
          unassessed: '尚未评估', eligible: '通过初筛', favorites: '我的收藏', blocked: '已跳过' };
      },
      reviewBreakdown() {
        const counts = new Map();
        for (const job of this.groups.review) {
          for (const label of new Set(reviewLabels(job))) counts.set(label, (counts.get(label) ?? 0) + 1);
        }
        const items = [...counts].map(([label, count]) => ({ label, count })).sort((a,b) => b.count - a.count);
        if (this.reviewCategory && !counts.has(this.reviewCategory)) items.push({ label: this.reviewCategory, count: 0 });
        return items;
      },
      multipleReviewReasons() { return this.reviewBreakdown.reduce((sum, row) => sum + row.count, 0) > this.groups.review.length; },
      rows() {
        const items = (this.groups[this.scope] ?? []).filter(job => this.scope !== 'review' || !this.reviewCategory || reviewLabels(job).includes(this.reviewCategory));
        if (this.nearest) items.sort((a,b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
        else if (this.scope === 'eligible') items.sort((a,b) => Number(a.tracked) - Number(b.tracked));
        else if (this.dateLimited) items.sort((a,b) => (b.observation?.date ?? b.application?.date ?? '').localeCompare(a.observation?.date ?? a.application?.date ?? ''));
        return items;
      },
      emptyText() {
        if (!this.validDateRange) return '开始日期应早于或等于结束日期。';
        if (this.dateLimited) return '所选日期和筛选范围内暂无记录。';
        if (this.query || this.platform || this.city || this.untracked || this.applicationFilter || this.reviewCategory) return '没有符合筛选条件的岗位。';
        if (this.scope === 'favorites') return '还没有收藏。在岗位旁点「收藏」，下次就能在这里找到。';
        if (this.scope === 'blocked') return '暂无因公司偏好或面试进展而跳过的岗位。';
        if (!this.jobs.length && !this.temporary) return '还没有收录岗位。对求职助手说「按我的偏好找岗位」即可开始。';
        return '当前范围没有岗位，试试调整求职偏好。';
      },
    },
    watch: {
      initial(scope) { this.scope = scope; this.limit = 20; },
      context(value) { Object.assign(this, filters(), value, { scope: this.initial }); },
      city(){ this.limit=20; }, query() { this.limit = 20; }, platform() { this.limit = 20; }, untracked() { this.limit = 20; },
      dateFrom() { this.limit = 20; }, dateTo() { this.limit = 20; }, dateSource() { this.limit = 20; }, applicationFilter() { this.limit = 20; },
      reviewCategory() { this.limit = 20; },
    },
    methods: {
      select(scope) { if (this.temporary) Object.assign(this, filters()); this.scope = scope; this.reviewCategory = ''; this.limit = 20; },
      clearFilters() { Object.assign(this, filters()); },
      chooseDate(preset) {
        const date = preset === 'today' ? this.today : preset === 'yesterday' ? priorDay(this.today) : '';
        this.dateFrom = this.dateTo = date || '';
      },
      applicationName(job) {
        if (job.prior) return '此前已投递';
        if (job.later) return '后续已发简历';
        return job.application ? applicationLabels[job.application.status] : '未投递';
      },
    },
    template: `
      <section class="panel selection" aria-label="本地岗位">
        <div class="table-tabs" aria-label="岗位范围">
          <button type="button" v-for="(label,key) in tabs" :key="key"
            :aria-pressed="scope === key" @click="select(key)">{{ label }} <span>{{ groups[key].length }}</span></button>
          <button type="button" v-if="scope === 'matches'" aria-pressed="true">今日新匹配 {{ groups.matches.length }}</button>
        </div>
        <div class="selection-filters">
          <input class="search-field" type="search" v-model="query" aria-label="搜索本地岗位" placeholder="搜索岗位、公司或城市">
          <select v-model="platform" aria-label="筛选平台">
            <option value="">全部平台</option>
            <option v-for="(name,key) in platforms" :key="key" :value="key">{{ name }}</option>
          </select>
          <select v-model="city" aria-label="筛选城市"><option value="">全部城市</option><option v-for="c in [...new Set(jobs.map(r=>r.city).filter(Boolean))]">{{c}}</option></select>
          <label><input type="checkbox" v-model="untracked">只看未跟踪</label>
          <label><input type="checkbox" v-model="nearest">离家近优先</label>
          <small aria-live="polite">{{ rows.length }} 个岗位</small>
        </div>
        <div v-if="!temporary" class="selection-filters selection-dates" aria-label="岗位日期与投递状态">
          <div class="date-quick" aria-label="快速日期筛选">
            <button type="button" class="button" :aria-pressed="!dateLimited" @click="chooseDate('all')">全部日期</button>
            <button type="button" class="button" aria-label="筛选今天记录" :aria-pressed="dateFrom === today && dateTo === today" @click="chooseDate('today')">今天</button>
            <button type="button" class="button" aria-label="筛选昨天记录" :aria-pressed="dateFrom === yesterday && dateTo === yesterday" @click="chooseDate('yesterday')">昨天</button>
          </div>
          <select v-model="dateSource" aria-label="日期依据"><option value="search">搜岗日期</option><option value="application">投递记录日期</option></select>
          <label>开始日期<input type="date" v-model="dateFrom" :max="today" aria-label="开始日期"></label>
          <label>结束日期<input type="date" v-model="dateTo" :max="today" aria-label="结束日期"></label>
          <select v-model="applicationFilter" aria-label="投递结果"><option value="">全部投递状态</option><option value="sent">已发简历</option><option value="notSent">未发简历</option><option value="contactOnly">仅沟通</option><option value="pending">待处理</option><option value="failed">投递失败</option><option value="already">此前已处理</option><option value="skipped">已跳过</option></select>
          <button type="button" class="profile-link" @click="clearFilters">清除筛选</button>
        </div>
        <p v-if="dateLimited && dateSource === 'search'" class="result-count">按搜索批次记录展示所选日期的去重岗位，包含新收录和再次搜到的岗位。</p>
        <p v-else-if="dateLimited && dateSource === 'application'" class="result-count">按所选日期的投递记录查看岗位及操作回执。</p>
        <p v-else-if="scope === 'eligible'" class="result-count">按所选平台和可核实的硬条件初筛。岗位方向、项目经验和文字要求还需结合简历判断。</p>
        <p v-if="scope === 'favorites'" class="result-count">可对求职助手说「帮我看收藏里有哪些岗位适合投」。收藏不会触发投递。</p>
        <p v-if="scope === 'blocked'" class="result-count">按公司偏好或面试进展跳过的岗位。</p>
        <div v-if="scope === 'review' && reviewBreakdown.length" class="review-reasons selection-review-reasons" role="group" aria-label="待核实原因">
          <span>待核实原因</span>
          <button type="button" class="review-reason-chip" :aria-pressed="!reviewCategory" @click="reviewCategory=''">全部 <b>{{ groups.review.length }}</b></button>
          <button type="button" v-for="reason in reviewBreakdown" :key="reason.label" class="review-reason-chip"
            :aria-label="'按' + reason.label + '筛选待核实岗位'" :aria-pressed="reviewCategory === reason.label" @click="reviewCategory=reason.label">{{ reason.label }} <b>{{ reason.count }}</b></button>
          <small v-if="multipleReviewReasons">部分岗位有多个待核实原因</small>
        </div>
        <div v-if="!rows.length" class="empty">{{ emptyText }}
          <button class="profile-link" v-if="query||platform||city||dateLimited||untracked||applicationFilter||reviewCategory" type="button" @click="clearFilters">清除筛选</button>
          <button class="profile-link" v-else-if="scope === 'favorites'" type="button" @click="select('all')">去选岗位</button>
          <button class="profile-link" v-else-if="connected && !temporary" type="button" @click="$emit('profile')">调整偏好</button>
        </div>
        <ul v-else class="selection-list">
          <li v-for="job in rows.slice(0,limit)" :key="job.platform + '/' + job.id">
            <div class="selection-title">
              <a v-if="job.url" :href="job.url" target="_blank" rel="noopener noreferrer">{{ job.title }}</a>
              <strong v-else>{{ job.title }}</strong>
              <small>{{ job.company }}</small>
            </div>
            <div><b>{{ job.salary || '薪资待核实' }}</b>
              <small>{{ platforms[job.platform] }} · {{ job.city || '地点待核实' }}<template v-if="job.distanceKm != null"> · {{ job.distanceKm.toFixed(1) }} km</template><template v-if="job.workSchedule"> · {{ job.workSchedule }}</template></small>
              <small v-if="job.observation">{{ job.observation.date }} 搜到 · {{ job.observation.record === 'added' ? '新收录' : job.observation.record === 'existing' ? '再次搜到' : '入库待确认' }}</small>
            </div>
            <div class="selection-fit">
              <span class="pill" :class="{ talking: temporary ? job.eligible && job.inScope : job.assessment.status === 'matched' }">{{ temporary ? results[job.status] : assessments[job.assessment.status] }}</span>
              {{ job.tracked ? '已跟踪' : '未跟踪' }}
              <template v-if="!temporary">
                <small v-if="job.assessment.reason">{{ job.assessment.reason }}</small>
                <small v-if="job.otherReasons.length">{{ job.otherReasons.join('、') }}</small>
                <small v-if="['matched','review'].includes(job.assessment.status) && job.fitReason && job.fitReason !== job.assessment.reason">{{ job.fitReason }}</small>
                <small v-else-if="job.currentMatch && job.match">{{ levels[job.match] }}</small>
                <small v-if="['matched','review'].includes(job.assessment.status) && job.matchGaps?.length">匹配待确认：{{ job.matchGaps.join('、') }}</small>
                <small v-if="job.assessment.status === 'review' && job.observation && job.observation.matchAssessed === false">简历匹配尚未评估</small>
                <small v-else-if="job.assessment.status === 'review' && job.observation?.matchAssessed == null && !job.hasMatch">简历匹配结论未记录</small>
                <small class="selection-application"><b>{{ applicationName(job) }}</b><template v-if="job.application?.date"> · {{ job.application.date }}</template></small>
                <small v-if="job.notAppliedReason">{{ job.notAppliedReason }}</small>
                <small v-if="job.interviewExcluded || job.blocked || job.availability === 'closed'">{{ job.interviewExcluded ? '面试进展已跳过' : job.blocked ? '不再推荐' : '已下架' }}</small>
              </template>
              <template v-else><small v-if="job.reasons?.length">{{ job.reasons.join('、') }}</small><small v-else-if="job.match">{{ levels[job.match] }}</small></template>
            </div>
            <div class="selection-actions" v-if="connected">
              <button v-if="!job.activityOnly" class="button star" :aria-pressed="!!job.favoriteAt" type="button" :disabled="busy"
                @click="$emit('change',job,'favorite')">{{ job.favoriteAt ? '★ 已收藏' : '☆ 收藏' }}</button>
              <button v-if="!temporary && job.recordKey" class="profile-link" type="button" @click="$emit('track',job)">查看进展</button>
              <button v-else-if="!temporary && !job.activityOnly && !job.tracked && !job.blocked" class="button" type="button" @click="$emit('applied',job)">登记已投</button>
              <button v-if="job.interviewExcluded && !temporary && !job.recordKey" class="profile-link" type="button"
                @click="$emit('interview',job.interviewId)">查看面试进展</button>
              <button v-else-if="!temporary&&!job.activityOnly&&!job.interviewExcluded" class="profile-link" type="button" :disabled="busy"
                @click="$emit('change',job,'block')">{{ job.blocked ? '恢复推荐' : '不再推荐' }}</button>
            </div>
          </li>
        </ul>
        <button v-if="rows.length > limit" class="button more" type="button" @click="limit += 20">显示更多岗位</button>
      </section>`,
  };
})();

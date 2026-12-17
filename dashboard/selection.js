(() => {
  'use strict';
  const results = { eligible: '通过初筛', review: '待核实', excluded: '已排除' };
  const levels = { high: '高度匹配', medium: '部分匹配', low: '匹配度低' };
  const filters = () => ({ query: '', city:'', platform: '', untracked: false, nearest: false, limit: 20 });
  window.JobTrailSelection = {
    props: {
      jobs: Array, platforms: Object, connected: Boolean, busy: Boolean, temporary: Boolean,
      initial: { type: String, default: 'eligible' },
    },
    emits: ['change', 'profile', 'interview','track','applied'],
    data() { return { ...filters(), scope: this.initial, results, levels }; },
    computed: {
      groups() {
        const selected = this.jobs.filter(job => job.inScope);
        return {
          eligible: selected.filter(j => j.eligible), review: selected.filter(j => j.status === 'review'),
          excluded: selected.filter(j => j.status === 'excluded'),
          matches: this.jobs.filter(j => j.newMatched), all: this.jobs,
          favorites: this.jobs.filter(j => j.favoriteAt).sort((a,b) => b.favoriteAt.localeCompare(a.favoriteAt)),
          blocked: this.jobs.filter(j => j.blocked),
        };
      },
      tabs() {
        if (this.temporary) return results;
        return { eligible: '通过初筛', favorites: '我的收藏', all: '全部岗位', blocked: '已跳过' };
      },
      rows() {
        const query = this.query.trim().toLowerCase();
        const items = this.groups[this.scope].filter(job =>
          (!this.city || job.city===this.city) && (!this.platform || job.platform === this.platform) && (!this.untracked || !job.tracked)
          && (!query || [job.company,job.title,job.city].join(' ').toLowerCase().includes(query)));
        if (this.nearest) items.sort((a,b) => (a.distanceKm ?? Infinity) - (b.distanceKm ?? Infinity));
        else if (this.scope === 'eligible') items.sort((a,b) => Number(a.tracked) - Number(b.tracked));
        return items;
      },
      emptyText() {
        if (this.groups[this.scope].length) return '没有符合筛选条件的岗位。';
        if (this.scope === 'favorites') return '还没有收藏。在岗位旁点「收藏」，下次就能在这里找到。';
        if (this.scope === 'blocked') return '暂无因公司偏好或面试进展而跳过的岗位。';
        if (!this.jobs.length && !this.temporary) return '还没有收录岗位。对求职助手说「按我的偏好找岗位」即可开始。';
        return '当前范围没有岗位，试试调整求职偏好。';
      },
    },
    watch: {
      initial(scope) { this.select(scope); },
      city(){ this.limit=20; }, query() { this.limit = 20; }, platform() { this.limit = 20; }, untracked() { this.limit = 20; },
    },
    methods: {
      select(scope) { Object.assign(this, filters(), { scope }); },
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
        <p v-if="scope === 'eligible'" class="result-count">按所选平台和可核实的硬条件初筛。岗位方向、项目经验和文字要求还需结合简历判断。</p>
        <p v-if="scope === 'favorites'" class="result-count">可对求职助手说「帮我看收藏里有哪些岗位适合投」。收藏不会触发投递。</p>
        <p v-if="scope === 'blocked'" class="result-count">按公司偏好或面试进展跳过的岗位。</p>
        <div v-if="!rows.length" class="empty">{{ emptyText }}
          <button class="profile-link" v-if="groups[scope].length" type="button" @click="select(scope)">清除筛选</button>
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
            </div>
            <div class="selection-fit">
              <span class="pill" :class="{ talking: job.eligible && job.inScope }">{{ job.interviewExcluded ? '已跳过' : job.blocked ? '不再推荐' : job.availability === 'closed' ? '已下架' : !job.inScope ? '未选平台' : results[job.status] }}</span>
              {{ job.tracked ? '已跟踪' : '未跟踪' }}
              <small v-if="job.reasons?.length">{{ job.reasons.join('、') }}</small>
              <small v-else-if="job.match">{{ levels[job.match] }}</small>
            </div>
            <div class="selection-actions" v-if="connected">
              <button class="button star" :aria-pressed="!!job.favoriteAt" type="button" :disabled="busy"
                @click="$emit('change',job,'favorite')">{{ job.favoriteAt ? '★ 已收藏' : '☆ 收藏' }}</button>
              <button v-if="!temporary && job.recordKey" class="profile-link" type="button" @click="$emit('track',job)">查看进展</button>
              <button v-else-if="!temporary && !job.tracked && !job.blocked" class="button" type="button" @click="$emit('applied',job)">登记已投</button>
              <button v-if="job.interviewExcluded && !temporary && !job.recordKey" class="profile-link" type="button"
                @click="$emit('interview',job.interviewId)">查看面试进展</button>
              <button v-else-if="!temporary&&!job.interviewExcluded" class="profile-link" type="button" :disabled="busy"
                @click="$emit('change',job,'block')">{{ job.blocked ? '恢复推荐' : '不再推荐' }}</button>
            </div>
          </li>
        </ul>
        <button v-if="rows.length > limit" class="button more" type="button" @click="limit += 20">显示更多岗位</button>
      </section>`,
  };
})();

(() => {
  'use strict';

  // A classic script also loads when the saved snapshot is opened via file://.
  let mapScript;
  function loadLeaflet() {
    if (window.L) return Promise.resolve();
    return mapScript ??= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = './node_modules/leaflet/dist/leaflet.js';
      script.onload = resolve;
      script.onerror = () => {
        mapScript = null;
        script.remove();
        reject(new Error('本地地图组件加载失败'));
      };
      document.head.appendChild(script);
    });
  }

  const pointPriority = { manual: 3, platform: 2, amap: 1 };

  function distance(home, place) {
    if (!home || !place) return null;
    const rad = Math.PI / 180;
    const dLat = (place.lat - home.lat) * rad;
    const dLng = (place.lng - home.lng) * rad;
    const a = Math.sin(dLat / 2) ** 2
      + Math.cos(home.lat * rad) * Math.cos(place.lat * rad) * Math.sin(dLng / 2) ** 2;
    return 12_742.0176 * Math.asin(Math.sqrt(Math.min(1, a)));
  }

  async function request(action = '', input) {
    const options = input === undefined ? {} : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
    };
    const response = await fetch('./api/map' + (action ? '/' + action : ''), options);
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || '本地位置保存失败。');
    return payload;
  }

  window.JobTrailNearby = {
    props: { jobs: { type: Array, required: true }, platforms: { type: Object, required: true }, connected: Boolean,
      busy: Boolean, listingNotice: String },
    emits: ['location-change','change'],
    data() {
      return {
        home: null, points: {}, keyConfigured: false, key: '', settingsOpen: false,
        address: '', addressMatches: [], homeDraft: null, pinDraft: null, pick: null,
        editingHome: false, searching: false, saving: false, error: '', notice: '',
        platform: '', city: '', query: '', limit: 20, selected: null, batch: null, mapKit: null, tileError: false,
        radius: '', scope: 'all',
      };
    },
    computed: {
      cities() {
        return [...new Set(this.jobs.map(job => job.city).filter(Boolean))].sort((a,b) => a.localeCompare(b, 'zh-CN'));
      },
      locations() {
        const groups = new Map();
        const query = this.query.trim().toLocaleLowerCase();
        for (const job of this.jobs) {
          if (this.scope === 'eligible' && (!job.eligible || !job.inScope)) continue;
          if (this.scope === 'favorites' && !job.favoriteAt) continue;
          if (this.scope === 'active' && job.availability === 'closed') continue;
          if (this.platform && job.platform !== this.platform) continue;
          if (this.city && job.city !== this.city) continue;
          if (query && ![job.company, job.title].join(' ').toLocaleLowerCase().includes(query)) continue;
          for (const place of job.places) {
            const key = JSON.stringify([job.company, place.id]);
            if (!groups.has(key)) {
              groups.set(key, {
                key, company: job.company, place: { ...place, city: job.city }, point: null, jobs: [],
              });
            }
            const group = groups.get(key);
            const cached = this.points[place.id];
            const point = cached?.source === 'manual' ? cached : place.point ?? cached;
            if (point && (pointPriority[point.source] ?? 1) > (pointPriority[group.point?.source] ?? 0)) {
              group.point = point;
              group.place = { ...place, city: job.city };
            }
            group.jobs.push(job);
          }
        }
        return [...groups.values()].map(item => ({ ...item, km: distance(this.home, item.point) }))
          .filter(item => !this.radius || (item.km != null && item.km <= this.radius))
          .sort((a,b) => (a.km ?? Infinity) - (b.km ?? Infinity)
          || Number(!a.point) - Number(!b.point) || a.company.localeCompare(b.company, 'zh-CN'));
      },
      locatedCount() { return this.locations.filter(item => item.point).length; },
      pendingPlaces() {
        return [...new Map(this.locations.filter(item => !item.point && item.place.address)
          .map(item => [item.place.id, item.place])).values()];
      },
    },
    async mounted() {
      try {
        await loadLeaflet();
        if (!this.$refs.mapContainer?.isConnected) return;
        this.createMap();
      } catch {
        this.tileError = true;
      }
      if (this.connected) {
        try {
          const data = await request();
          this.home = data.home;
          this.points = data.points;
          this.keyConfigured = data.keyConfigured;
        } catch (error) { this.error = error.message; }
      }
      this.drawMarkers();
      this.fitLocations();
    },
    beforeUnmount() {
      if (this.batch) this.batch.stop = true;
      this.mapKit?.map.remove();
      this.mapKit = null;
    },
    watch: {
      locations() { this.drawMarkers(); },
      platform() { this.limit = 20; this.$nextTick(this.fitLocations); },
      city() { this.limit = 20; this.$nextTick(this.fitLocations); },
      query() { this.limit = 20; },
      radius() { this.limit = 20; this.$nextTick(this.fitLocations); },
      scope() { this.limit = 20; this.$nextTick(this.fitLocations); },
    },
    methods: {
      createMap() {
        const region = this.cities.some(city => /东莞|广州|深圳|佛山|惠州/.test(city));
        const map = L.map(this.$refs.mapContainer, { zoomAnimation: false, fadeAnimation: false })
          .setView(region ? [23.0225, 113.747] : [34.3, 106.2], region ? 9 : 4);
        L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
          maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        }).on('tileerror', () => { this.tileError = true; }).on('tileload', () => { this.tileError = false; }).addTo(map);
        this.mapKit = Vue.markRaw({ map, layers: L.layerGroup().addTo(map), preview: L.layerGroup().addTo(map), markers: new Map() });
        map.on('click', event => this.handleMapClick(event.latlng));
      },
      kilometers(km) { return km < 0.1 ? km.toFixed(2) : km.toFixed(1); },
      editHome() {
        this.resetStatus();
        this.clearPick();
        this.editingHome = true;
        this.address = this.home?.address === '家' ? '' : this.home?.address ?? '';
        this.homeDraft = this.home;
      },
      resetAddressMatch() {
        this.addressMatches = [];
        this.homeDraft = null;
        this.pinDraft = null;
        this.drawPreview();
      },
      resetStatus() { this.error = ''; this.notice = ''; },
      async saveServiceKey() {
        this.resetStatus();
        this.saving = true;
        try {
          await request('key', { key: this.key });
          this.keyConfigured = true;
          this.key = '';
          this.settingsOpen = false;
          this.notice = '已保存地址定位设置。';
        } catch (error) { this.error = error.message; }
        finally { this.saving = false; }
      },
      async searchHome() {
        this.resetStatus();
        this.clearPick();
        this.resetAddressMatch();
        this.searching = true;
        try {
          const searched = this.address;
          const { matches } = await request('search', { address: searched });
          if (this.address !== searched || !this.editingHome) return;
          this.addressMatches = matches;
          if (matches.length === 1) this.selectHomeMatch(matches[0]);
          if (!matches.length) this.notice = '未找到精确位置。可以补充门牌，或在地图上选点。';
        } catch (error) { this.error = error.message; }
        finally { this.searching = false; }
      },
      selectHomeMatch(match) {
        this.homeDraft = match;
        this.pinDraft = match;
        this.drawPreview();
        this.mapKit?.map.setView([match.lat, match.lng], 16);
      },
      pickHome() {
        this.resetStatus();
        this.pick = { type: 'home' };
        this.pinDraft = this.homeDraft;
        this.drawPreview();
        this.mapKit?.map.getContainer().focus();
      },
      pickWorkplace(item) {
        this.resetStatus();
        this.editingHome = false;
        this.pick = { type: 'workplace', id: item.place.id };
        this.pinDraft = null;
        this.drawPreview();
        this.mapKit?.map.getContainer().focus();
      },
      handleMapClick(coords) {
        if (!this.pick) return;
        this.pinDraft = { lat: coords.lat, lng: coords.lng };
        if (this.pick.type === 'home') this.homeDraft = this.pinDraft;
        this.drawPreview();
      },
      markMapCenter() {
        if (this.mapKit) this.handleMapClick(this.mapKit.map.getCenter());
      },
      clearPick() {
        this.pick = null;
        this.pinDraft = null;
        this.drawPreview();
      },
      cancelPick() {
        this.clearPick();
        this.editingHome = false;
        this.homeDraft = null;
        this.addressMatches = [];
      },
      async saveHome() {
        if (!this.homeDraft) return;
        this.resetStatus();
        this.saving = true;
        try {
          this.home = await request('home', { ...this.homeDraft, address: this.address || this.homeDraft.label });
          this.$emit('location-change');
          this.cancelPick();
          this.notice = '住址已保存，已定位的工作地点已按距离排序。';
          this.drawMarkers();
          this.fitLocations();
        } catch (error) { this.error = error.message; }
        finally { this.saving = false; }
      },
      async saveWorkplace() {
        if (!this.pinDraft || this.pick?.type !== 'workplace') return;
        this.resetStatus();
        this.saving = true;
        try {
          const id = this.pick.id;
          const { point } = await request('pin', { ...this.pinDraft, id });
          this.points[id] = point;
          this.$emit('location-change');
          this.clearPick();
          this.notice = '工作地点已保存。';
        } catch (error) { this.error = error.message; }
        finally { this.saving = false; }
      },
      async locateCompanies() {
        this.resetStatus();
        const inputs = this.pendingPlaces;
        this.batch = { total: inputs.length, done: 0, found: 0, stop: false };
        try {
          for (const place of inputs) {
            if (this.batch.stop) break;
            const { point } = await request('locate', { id: place.id });
            this.batch.done += 1;
            if (!point) continue;
            this.points[place.id] = point;
            this.batch.found += 1;
          }
          const waited = this.batch.done - this.batch.found;
          if (this.batch.found) this.$emit('location-change');
          this.notice = '已定位 ' + this.batch.found + ' 处工作地点' + (waited ? '，另有 ' + waited + ' 处可手动标记。' : '。');
        } catch (error) {
          this.error = error.message + (this.batch.found ? ' 已定位的地点已保存。' : '');
        } finally {
          this.batch = null;
          this.fitLocations();
        }
      },
      drawPreview() {
        if (!this.mapKit) return;
        this.mapKit.preview.clearLayers();
        if (!this.pinDraft) return;
        L.circleMarker([this.pinDraft.lat, this.pinDraft.lng], {
          color: '#173747', fillColor: '#ffc46b', fillOpacity: 1, radius: 11, weight: 3, interactive: false,
        }).addTo(this.mapKit.preview);
      },
      drawMarkers() {
        const kit = this.mapKit;
        if (!kit) return;
        kit.layers.clearLayers();
        kit.markers.clear();
        if (this.home) {
          const icon = L.divIcon({ className: 'home-icon', html: '<span>家</span>', iconSize: [32,32], iconAnchor: [16,16] });
          L.marker([this.home.lat, this.home.lng], { icon, title: '家', alt: '家', zIndexOffset: 700 }).addTo(kit.layers);
        }
        const located = this.locations.filter(item => item.point);
        located.forEach((item, index) => {
          const rank = this.home ? String(index + 1) : '•';
          const icon = L.divIcon({ className: 'company-icon', html: '<span>' + rank + '</span>', iconSize: [26,26], iconAnchor: [13,13] });
          const marker = L.marker([item.point.lat, item.point.lng], { icon, title: item.company, alt: item.company })
            .bindTooltip(() => {
              const name = document.createElement('span');
              name.textContent = item.company + (item.km === null ? '' : ' · ' + this.kilometers(item.km) + ' 公里');
              return name;
            }).on('click', () => { this.selected = item.key; })
            .addTo(kit.layers);
          kit.markers.set(item.key, marker);
        });
      },
      fitLocations() {
        if (!this.mapKit || this.pick) return;
        const map = this.mapKit.map;
        const points = this.locations.filter(item => item.point).map(item => [item.point.lat, item.point.lng]);
        if (this.home) points.push([this.home.lat, this.home.lng]);
        if (points.length === 1) map.setView(points[0], 14);
        else if (points.length) map.fitBounds(points, { padding: [36,36], maxZoom: 15 });
        map.invalidateSize({ pan: false });
      },
      focusLocation(item) {
        if (!this.mapKit || !item.point) return;
        this.selected = item.key;
        this.mapKit.map.setView([item.point.lat, item.point.lng], Math.max(14, this.mapKit.map.getZoom()));
        this.mapKit.markers.get(item.key)?.openTooltip();
      },
    },
    template: `
      <section class="nearby-panel">
        <div class="page-heading">
          <div><h1>离家最近</h1><p>从住址到实际工作地点的直线距离</p></div>
          <button v-if="connected" type="button" class="button" @click="settingsOpen = !settingsOpen">地址定位设置</button>
        </div>

        <p v-if="!connected" class="status-line">双击项目里的「打开投递看板」启动本地服务，即可保存住址和工作地点。</p>
        <div v-if="settingsOpen && connected" class="panel location-settings">
          <div><h2>高德地址定位</h2><p class="muted">输入 Web 服务 Key 后，可按地址定位。点击查找或批量定位时会向高德发送相应的地址。</p></div>
          <label>Web 服务 Key<input v-model.trim="key" type="password" autocomplete="off" placeholder="在高德开放平台申请"></label>
          <button type="button" class="button primary" :disabled="!key || saving" @click="saveServiceKey">保存 Key</button>
          <a href="https://lbs.amap.com/api/webservice/summary/" target="_blank" rel="noopener noreferrer">申请说明</a>
        </div>

        <div class="home-band">
          <div><span class="location-tag">家</span><strong>{{ home?.address || '尚未设置家的位置' }}</strong></div>
          <button v-if="connected && !editingHome" type="button" class="button primary" @click="editHome">{{ home ? '修改住址' : '添加住址' }}</button>
        </div>
        <div v-if="editingHome" class="panel home-editor">
          <label>住址<input v-model.trim="address" autocomplete="off" placeholder="例如：东莞市南城街道某小区" @input="resetAddressMatch"></label>
          <button type="button" class="button" :disabled="searching || !address || !keyConfigured" @click="searchHome">{{ searching ? '查找中' : '查找地址' }}</button>
          <button type="button" class="button" @click="pickHome">地图选点</button>
          <button type="button" class="button primary" :disabled="!homeDraft || saving" @click="saveHome">保存住址</button>
          <button type="button" class="button" @click="cancelPick">取消</button>
          <p v-if="!keyConfigured" class="muted editor-note">可以直接在地图上标记住址。文字查找需要高德 Web 服务 Key。</p>
          <div class="address-results" v-if="addressMatches.length">
            <button type="button" class="button" v-for="match in addressMatches" :key="match.lat + ',' + match.lng" @click="selectHomeMatch(match)">{{ match.label }}</button>
          </div>
        </div>

        <p v-if="error || notice" class="status-line" :class="{ error }" role="status">{{ error || notice }}</p>
        <div class="nearby-layout">
          <section class="panel map-panel" aria-label="工作地点地图">
            <div class="map-header"><h2>工作地点</h2><button type="button" class="button" @click="fitLocations">查看全部地点</button></div>
            <div v-if="pick" class="pin-banner">
              <span>{{ pick.type === 'home' ? '点击地图设置家的位置' : '点击地图标记这处工作地点' }}</span>
              <button v-if="pick.type === 'workplace'" type="button" class="button primary" :disabled="!pinDraft || saving" @click="saveWorkplace">保存标记</button>
              <button type="button" class="button" @click="cancelPick">取消选点</button>
            </div>
            <div ref="mapContainer" class="map" aria-label="住址与公司位置" @keydown.enter.self.prevent="markMapCenter"></div>
            <p v-if="tileError" class="map-note" role="status">地图底图暂时不可用，已保存的地点和距离仍可查看。</p>
          </section>

          <section class="panel distance-panel" aria-labelledby="nearby-heading">
            <div class="distance-title"><h2 id="nearby-heading">按离家距离</h2><span>{{ locatedCount }} / {{ locations.length }} 处已定位</span></div>
            <div class="near-filters">
              <label class="search-field">搜索<input v-model="query" type="search" placeholder="公司或岗位"></label>
              <label>平台<select v-model="platform"><option value="">全部平台</option><option v-for="(label, id) in platforms" :key="id" :value="id">{{ label }}</option></select></label>
              <label>城市<select v-model="city"><option value="">全部城市</option><option v-for="name in cities" :key="name">{{ name }}</option></select></label>
              <label>离家距离<select v-model="radius" :disabled="!home"><option value="">不限</option><option v-for="n in [5,10,15,20,30,50]" :key="n" :value="n">{{ n }} 公里内</option></select></label>
              <label>岗位范围<select v-model="scope"><option value="all">全部岗位</option><option value="active">隐藏已下架</option><option value="eligible">通过初筛</option><option value="favorites">我的收藏</option></select></label>
            </div>
            <p class="result-count" v-if="listingNotice" role="status">{{ listingNotice }}</p>
            <div v-if="connected && pendingPlaces.length" class="locate-actions">
              <button v-if="batch" type="button" class="button" @click="batch.stop = true">停止定位</button>
              <button v-else type="button" class="button" :disabled="!keyConfigured" @click="locateCompanies">定位公司地址</button>
              <small v-if="batch">{{ batch.done }} / {{ batch.total }}</small>
              <small v-else-if="!keyConfigured">有平台坐标的岗位可直接排序。其余地点可在地图标记。</small>
            </div>
            <p class="empty" v-if="!locations.length">当前筛选没有工作地点。</p>
            <ol v-else class="distance-list">
              <li v-for="item in locations.slice(0, limit)" :key="item.key" :class="{ selected: selected === item.key }">
                <div class="distance-row">
                  <button type="button" class="job-link" :disabled="!item.point" @click="focusLocation(item)">{{ item.company }}</button>
                  <b v-if="item.km !== null" class="num">{{ kilometers(item.km) }} <small>公里</small></b>
                  <small v-else>{{ item.point ? '待设住址' : '待定位' }}</small>
                </div>
                <p>{{ item.place.address || item.place.city || '地址未收录' }}<span v-if="item.place.kind === 'office'" class="muted"> · 公司办公地址</span><span v-if="item.point?.source === 'platform'" class="muted"> · 平台坐标</span></p>
                <ul class="roles">
                  <li v-for="job in item.jobs" :key="job.platform + job.id">
                    <a v-if="job.url" :href="job.url" target="_blank" rel="noopener noreferrer">{{ job.title }}</a><span v-else>{{ job.title }}</span>
                    <button type="button" v-if="connected" class="profile-link map-star" :aria-pressed="!!job.favoriteAt" :disabled="busy"
                      @click="$emit('change',job,'favorite')">{{ job.favoriteAt ? '★ 已收藏' : '☆ 收藏' }}</button>
                    <small>{{ platforms[job.platform] || job.platform }}<template v-if="job.salary"> · {{ job.salary }}</template><template v-if="job.availability === 'closed'"> · 已下架</template></small>
                  </li>
                </ul>
                <button v-if="connected && !item.point" class="text-button" type="button" @click="pickWorkplace(item)">在地图标记</button>
              </li>
            </ol>
            <button v-if="locations.length > limit" type="button" class="button more" @click="limit += 20">查看更多</button>
          </section>
        </div>
      </section>
    `,
  };
})();

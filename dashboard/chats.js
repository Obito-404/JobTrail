(() => {
  'use strict';
  const clock = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'});
  async function request(key,param='key',body=null) {
    const path = './api/profile/chats' + (key ? '?'+param+'=' + encodeURIComponent(key) : '');
    const options = {headers:{'X-JobTrail-Profile':'1'},cache:'no-store'};
    if (!body && typeof AbortSignal!=='undefined' && AbortSignal.timeout) options.signal=AbortSignal.timeout(15000);
    if(body){
      options.method='POST';
      options.headers['Content-Type']='application/json';
      options.body=JSON.stringify(body);
    }
    const response = await fetch(path,options);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '无法读取聊天记录。');
    return result;
  }
  window.JobTrailChats = {
    request,
    props: { platforms:Object },
    emits: ['updated'],
    data() { return { threads:[], active:null, messages:[], query:'', platform:'', scope:'', own:false,
      error:'', loading:false, seq:0, limit:40, fetching:false, pending:null, record:'', saving:false }; },
    computed: {
      visible() {
        const text=this.query.trim().toLowerCase();
        const show={
          sent:t=>t.outgoing, hr:t=>t.incoming, pending:t=>t.needsReply, unlinked:t=>t.unlinkedReview,
          partial:t=>t.coverage==='partial', drafts:t=>t.draftCount,
        }[this.scope];
        return this.threads.filter(t=>(!this.platform || this.platform===t.platform) && (!show || show(t)) &&
          (!text || [t.title,t.company,t.chatCompany,t.recruiter].join(' ').toLowerCase().includes(text)));
      },
      bubbles() { return this.messages.filter(m=>m.direction!=='draft' && (!this.own || m.direction==='outgoing')); },
      drafts() { return this.messages.filter(m=>m.direction==='draft'); },
      total() { return this.visible.reduce((n,t)=>n+t.outgoing+t.incoming,0); },
    },
    watch: {
      query() { this.filter(); }, platform() { this.filter(); }, scope() { this.filter(); }, own() { this.toEnd(); },
    },
    methods: {
      time(value) { return value ? clock.format(new Date(value)) : ''; },
      async syncSaved() {
        if (!this.$refs.dialog.open) return;
        if (this.fetching || this.loading || this.saving) return false;
        const seq=this.seq, key=this.active?.key;
        const all=await request();
        const thread=key && all.find(item=>item.key===key);
        const [pending,messages]=thread ? await Promise.all([
          thread.unlinkedReview ? request(key,'pending') : null,request(key),
        ]) : [];
        if (seq!==this.seq || this.saving || !this.$refs.dialog.open) return false;
        this.threads=all;
        if (!thread) {
          if (key) this.back();
          return;
        }
        if (this.pending?.messageKey!==pending?.messageKey) this.record='';
        this.active=thread;
        this.messages=messages;
        this.pending=pending;
      },
      async open(key,scope='') {
        this.clear();
        this.scope=scope;
        this.$refs.dialog.showModal();
        this.fetching=true;
        const seq=++this.seq;
        try {
          const all=await request();
          if (this.seq!==seq) return;
          this.threads=all;
          this.fetching=false;
          if (key) {
            const thread=all.find(item=>item.key===key);
            if (thread) this.select(thread);
            else this.error='该会话暂未保存消息，请在对话中让求职助手同步。';
          }
        } catch(error) {
          if (this.seq===seq) { this.fetching=false; this.error=error.message; }
        }
      },
      close() { this.$refs.dialog.close(); },
      filter() {
        this.limit=40;
        if (this.active && !this.visible.includes(this.active)) this.back();
      },
      back() { this.pending=null; this.record=''; this.seq++; this.active=null; this.messages=[]; this.error=''; this.loading=false; },
      clear() {
        this.back(); this.threads=[]; this.query=''; this.platform=''; this.scope=''; this.own=false; this.fetching=false;
      },
      closed() {
        this.clear();
        if (location.hash==='#chats') history.replaceState(null,'','#records');
      },
      async select(thread) {
        this.back();
        const seq=this.seq;
        this.active=thread;
        this.loading=true;
        this.own=false;
        try {
          const pending=thread.unlinkedReview ? await request(thread.key,'pending') : null;
          const result=await request(thread.key);
          if(seq===this.seq)this.pending=pending;
          if (seq===this.seq) { this.messages=result; this.toEnd(); }
        } catch(error) { if (this.seq===seq) this.error=error.message; }
        finally { if (this.seq===seq) this.loading=false; }
      },
      async update(action) {
        if(this.saving || !this.pending)return;
        this.saving=true;
        const key=this.active.key, seq=this.seq;
        try {
          const snapshot=await request(null,'key',{key,action,messageKey:this.pending.messageKey,recordKey:this.record});
          if(this.seq===seq)this.close();
          this.$emit('updated',snapshot,this.seq===seq && action==='link' ? key : null);
        } catch(error) { if(this.seq===seq)this.error=error.message; }
        finally {this.saving=false;}
      },
      toEnd() {
        this.$nextTick(()=>{ const box=this.$refs.bubbles; if (box) box.scrollTop=box.scrollHeight; });
      },
    },
    template:`
      <dialog class="chat-dialog" ref="dialog" aria-labelledby="chat-heading" @close="closed">
        <div class="chat-top">
          <div><h2 id="chat-heading">聊天记录</h2><small>本地 {{ visible.length }} 个会话，{{ total }} 条双方消息</small></div>
          <button class="button" type="button" @click="close">关闭</button>
        </div>
        <div class="chat-columns" :class="{'has-thread':active}">
          <aside>
            <div class="chat-search">
              <input v-model="query" type="search" placeholder="公司、岗位或 HR" aria-label="查找会话">
              <select aria-label="聊天平台" v-model="platform"><option value="">全部平台</option>
                <option v-for="(name,id) in platforms" :key="id" :value="id">{{ name }}</option>
              </select>
              <select aria-label="会话筛选" v-model="scope">
                <option value="">全部会话</option><option value="sent">我发过消息</option>
                <option value="hr">有 HR 来信</option><option value="pending">本地待查看</option>
                <option value="drafts">未发送及待核实草稿</option>
                <option value="unlinked">待查看 · 未关联</option><option value="partial">部分记录</option>
              </select>
            </div>
            <p class="empty" v-if="!active && error" role="status">{{ error }}</p>
            <div class="chat-contacts">
              <button v-for="t in visible.slice(0,limit)" :key="t.key" type="button" class="chat-contact"
                @click="select(t)" :aria-pressed="active?.key===t.key">
                <span class="chat-name"><strong>{{ t.company || t.recruiter || '未关联公司' }}</strong>
                  <small v-if="t.lastAt || t.lastDay || t.dateLabel">{{ t.lastAt ? time(t.lastAt).slice(5) : t.lastDay?.slice(5) || '原文 '+t.dateLabel }}</small>
                </span>
                <span>{{ t.title || '岗位待核实' }}<template v-if="t.recruiter"> · {{ t.recruiter }}</template></span>
                <small>{{ platforms[t.platform] }} · 我发出 {{ t.outgoing }} · HR {{ t.incoming }}<b v-if="t.needsReply"> · 待查看</b></small>
                <small v-if="t.draftCount">草稿 {{ t.draftCount }} 条</small>
              </button>
              <button v-if="visible.length>limit" type="button" class="button more" @click="limit+=40">加载更多会话</button>
              <p class="empty" v-if="!visible.length">{{ fetching?'正在读取…':threads.length?'没有符合条件的会话。':'暂无本地消息。可让求职助手同步聊天记录。' }}</p>
            </div>
          </aside>
          <div class="chat-transcript" v-if="active">
            <div class="chat-meta">
              <button class="profile-link chat-back" type="button" @click="back">‹ 返回会话</button>
              <h3>{{ active.company || '未关联公司' }} · {{ active.recruiter || 'HR' }}</h3>
              <small>{{ platforms[active.platform] }} · {{ active.title || '岗位待核实' }}<template v-if="active.chatCompany"> · 会话显示为「{{ active.chatCompany }}」</template></small>
              <div><small>{{ active.coverage==='visible'?'已同步网页可见消息':'部分记录' }}<template v-if="active.observedAt"> · {{ time(active.observedAt) }} 核对</template></small>
                <label><input type="checkbox" v-model="own">只看我发的</label>
              </div>
              <div class="chat-pending" v-if="pending">
                <template v-if="pending.choices.length">
                  <select v-model="record" aria-label="选择待关联的投递">
                    <option disabled value="">选择同平台的投递</option>
                    <option v-for="r in pending.choices" :key="r.key" :value="r.key">{{r.company}} · {{r.title}}</option>
                  </select>
                  <button class="button primary" :disabled="!record||saving" @click="update('link')">关联投递</button>
                </template>
                <small v-else>这个账号下没有可关联的投递。</small>
                <button class="profile-link" :disabled="saving" @click="update('handled')">标记已处理</button>
              </div>
            </div>
            <div class="chat-bubbles" ref="bubbles" aria-label="双方聊天">
              <p class="empty" role="status" v-if="loading || error || (!bubbles.length && (!drafts.length || own))">{{ error || (loading?'正在读取…':'还没有我发出的消息。') }}</p>
              <article v-for="(m,i) in bubbles" :key="i" :class="m.direction">
                <small>{{ m.direction==='system'?'系统':m.direction==='incoming'?'HR':'我' }}
                  {{ time(m.sentAt) || (m.dateLabel ? '原文 '+m.dateLabel : '') }}
                  <template v-if="m.source==='verified'"> · 发送凭据</template>
                  <template v-if="m.variant"> · {{ m.variant }}</template>
                  <template v-if="m.direction==='outgoing' && m.read!=null">{{ m.read?' · 已读':' · 未读' }}</template>
                </small>
                <p>{{ m.text }}</p>
              </article>
              <article v-for="(draft,i) in drafts" :key="'draft-'+i" class="draft" v-show="!own">
                <small>{{ draft.status==='pending' ? '发送待核实' : '未发送' }} · {{ draft.reason }}</small>
                <p>{{ draft.text }}</p>
              </article>
            </div>
          </div>
          <div v-else class="chat-intro"><h3>选择一个会话查看往来消息</h3>
            <p>本机记录包括已核实的发信凭据。待查看表示本地还有来信待处理，与平台的未读标记分开。</p>
            <p>想补齐历史，可对求职助手说「同步 BOSS 已读会话，保留未读」。</p>
          </div>
        </div>
      </dialog>`,
  };
})();

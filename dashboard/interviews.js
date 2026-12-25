(() => {
  'use strict';
  const interview={upcoming:'待面试',waiting:'等结果',offer:'Offer',done:'已结束'};
  const applied={reply:'待我回复',sent:'等 HR 回复',follow:'可跟进',talking:'沟通中',clarify:'待澄清',pending:'提交待确认',unknown:'进展待查'};
  const outcomes=['面试未通过','我已拒绝','面试已取消','邀约已过期','已入职'];
  const statusByResult={'面试未通过':'interview_failed','我已拒绝':'declined','面试已取消':'cancelled','邀约已过期':'expired','已入职':'onboarded'};
  const appointmentLabels={arranged:'平台面试安排',cancelled:'面试已取消',expired:'邀约已过期'};
  const modeIcon={'方式待确认':'clock','视频面试':'video','现场面试':'pin','电话面试':'phone'};
  const glyphs={
    user:'M15.7 7.3a3.7 3.7 0 1 1-7.4 0 3.7 3.7 0 0 1 7.4 0ZM4.5 20v-1.5c0-3 3-5 7.5-5s7.5 2 7.5 5V20',
    route:'M9 6a2.7 2.7 0 1 1-5.4 0A2.7 2.7 0 0 1 9 6ZM20.5 18a2.7 2.7 0 1 1-5.4 0 2.7 2.7 0 0 1 5.4 0ZM9 6h8a3 3 0 0 1 0 6H7a3 3 0 0 0 0 6h8',
    search:'M18 10.8a7.2 7.2 0 1 1-14.4 0 7.2 7.2 0 0 1 14.4 0ZM16 16l5 5',
    plus:'M5 12h14M12 5v14',left:'M15 5l-7 7 7 7',right:'M9 5l7 7-7 7',x:'M6 6l12 12M6 18L18 6',check:'M4 12l5 5L20 6',
    chat:'M6 4h12a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3h-8l-6 3v-4a3 3 0 0 1-1-2V7a3 3 0 0 1 3-3ZM8 9h8M8 13h5',
    edit:'M16 4l4 4M4 20l1-4L17 4a2.8 2.8 0 0 1 4 4L9 20l-5 1ZM14 20h7',video:'M5 6h9a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2ZM16 10l5-3v10l-5-3',
    pin:'M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 0 1 16 0ZM15 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0Z',
    phone:'M7 3H4q-1 0-1 2c1 9 7 15 16 16q2 0 2-2v-3l-5-2-2 2-6-6 2-2-2-5Z',
    clock:'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2',gift:'M3 9h18v4H3ZM5 13v8h14v-8M12 9v12M12 9C4 9 3 3 8 3q3 0 4 6 1-6 4-6c5 0 4 6-4 6Z',
    note:'M5 3h14a1 1 0 0 1 1 1v11l-6 6H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1ZM14 21v-6h6M8 8h8M8 12h4',
    calendar:'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2ZM3 10h18M8 3v4M16 3v4M8 15h3',
    link:'M14 10a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l3-3M10 14a4 4 0 0 0 6 0l4-4a4 4 0 1 0-6-6l-3 3',
    map:'M3 5l6-2 6 3 6-2v15l-6 2-6-3-6 2ZM9 3v15M15 6v15',
    list:'M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1',
    star:'M12 3l3 6 6.5 1-4.7 4.6 1.1 6.5-5.9-3-5.9 3 1.1-6.5L2.5 10 9 9Z',
  };
  const dateAt=delta=>{
    const d=new Date(Date.now()+delta*86400000);
    return new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai'}).format(d);
  };
  const dayText=d=>d?(+d.slice(5,7))+'月'+(+d.slice(8))+'日':'日期待定';
  const weekday=d=>d?'周'+'日一二三四五六'[new Date(d+'T12:00:00+08:00').getUTCDay()]:'';
  const relative=d=>!d?'时间待定':d===dateAt(0)?'今天':d===dateAt(1)?'明天':dayText(d);
  const roundName=n=>['','一面','二面','三面','四面','五面'][n] || '第 '+n+' 轮';
  const norm=s=>(s||'').normalize('NFKC').replace(/\s/g,'').toLowerCase();
  const same=(a,b)=>norm(a.company)===norm(b.company)&&(!a.role||!b.role||norm(a.role)===norm(b.role))&&(!a.city||!b.city||a.city===b.city);
  const matches=(r,q)=>norm([r.company,r.role,r.hr].join(' ')).includes(norm(q));
  const skip=r=>r.phase==='done'&&['面试未通过','我已拒绝'].includes(r.result);
  const isInterview=r=>Object.hasOwn(interview,r.phase);
  const last=r=>r.rounds.at(-1);
  const blank=()=>({date:'',time:'',mode:'方式待确认',place:'',note:'',result:'',phase:'upcoming',accepted:false,company:'',role:'',round:1});
  const round=d=>({date:d.date,time:d.time,mode:d.mode,place:d.place,note:d.note});

  const statusGroup = status => ['scheduled','interviewing','interview'].includes(status) ? 'upcoming'
    : ['passed','awaiting_result','needs_review'].includes(status) ? 'waiting'
    : ['offer','accepted'].includes(status) ? 'offer' : 'done';
  const phaseOf = row => row.lifecycle?.group==='records' ? row.lifecycle.phase
    : row.lifecycle?.group==='jobs' ? 'opportunity'
    : row.lifecycle?.group==='ended' ? 'archive'
    : row.needsReply ? 'reply' : row.followupReady ? 'follow'
    : ['rejected','unanswered','archived'].includes(row.currentStage) ? 'archive'
    : row.contacted && !row.applied && !row.resumeSent ? 'unknown' : 'sent';
  const dateTime = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Shanghai',dateStyle:'short',timeStyle:'short'});
  const copyRound = item => ({...round(blank()),...item});
  const shortDate = at => at ? dateTime.format(new Date(at)).slice(0,10) : '';
  const timelineLabel = { apply:'投递简历',contact:'主动开聊',resume_sent:'会话发送简历' };

  window.JobTrailInterviews = {
    statusGroup,
    props:{active:Boolean, communications:Boolean, connected:Boolean, snapshot:Object, platforms:Object},
    emits:['saved','detail','records','jobs','chats','locate'],
    components:{
      Glyph:{props:['name'],data:()=>({glyphs}),template:'<svg class="glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="glyphs[name]"/></svg>'},
      Conversation:{
        props:['messages','status'],
        template:`<div v-for="(m,i) in messages" :key="i" :class="{mine:m.direction==='outgoing'}">
          <small>{{m.direction==='outgoing'?'我':m.direction==='incoming'?'HR':'系统'}}　{{m.stamp}}</small><p>{{m.text}}</p>
        </div><p v-if="!messages.length" class="hint">{{status || '尚未同步这段聊天记录。'}}</p>`,
      },
    },
    data(){
      return { interview,modeIcon,dayText,relative,roundName,skip,last,outcomes,isInterview,appointmentLabels,
        chosenGroup:'', selected:null, drill:false, query:'', platform:'',limit:40,
        panel:'', notice:'', error:'', saving:false, draft:blank(), fixed:false, manual:false, extras:false,
        from:'', lookup:'', picks:[], target:null, earlier:[], thread:'', messages:[], chatStatus:'', sequence:0 };
    },
    computed:{
      page(){return this.active?'interviews':'apply';},
      categories(){
        if(this.active)return interview;
        const tabs = {...applied};
        if(!this.records.some(r=>r.phase==='clarify'))delete tabs.clarify;
        if(!this.records.some(r=>r.phase==='pending'))delete tabs.pending;
        if(this.chosenGroup==='opportunity')tabs.opportunity='机会池会话';
        if(this.chosenGroup==='archive')tabs.archive='已结束';
        return tabs;
      },
      records(){
        return this.snapshot.records.map(raw=>({
          ...raw,raw,id:raw.key,role:raw.title||'',hr:raw.recruiter||'',sources:[this.platforms[raw.platform]],
          phase:phaseOf(raw),rounds:[],links:[raw],
          recency:[raw.lastInboundAt,raw.lastOutboundAt,raw.stageAt,raw.lastAt,raw.lastDay].filter(Boolean).sort().at(-1)||'',
        })).sort((a,b)=>b.recency.localeCompare(a.recency));
      },
      meetings(){
        const index=new Map(this.snapshot.records.map(r=>[r.key,r]));
        return this.snapshot.interviews.map(raw=>{
          const links=(raw.recordKeys||[raw.recordKey]).map(k=>index.get(k)).filter(Boolean);
          return {...raw,raw,links,id:raw.id || raw.recordKey,role:raw.title||'',hr:links.find(r=>r.recruiter)?.recruiter,
            phase:raw.group||statusGroup(raw.status),sources:[...new Set(links.map(r=>this.platforms[r.platform]))],
            result:outcomes.find(name=>statusByResult[name]===raw.status)||'',accepted:raw.status==='accepted',
            rounds:raw.rounds.map(copyRound)};
        });
      },
      cards(){
        return this.active?this.meetings:this.records.filter(r=>!r.interview && !(r.currentStage==='interview' && r.company));
      },
      availablePlatforms(){return Object.values(this.platforms).concat(this.active?['手动添加']:[]);},
      matching(){
        return this.cards.filter(r=>matches(r,this.query)&&(!this.platform||r.sources.includes(this.platform)||(!r.sources.length&&this.platform==='手动添加')));
      },
      bucket(){
        if(Object.hasOwn(this.categories,this.chosenGroup))return this.chosenGroup;
        return Object.keys(this.categories).find(k=>this.matching.some(r=>r.phase===k))||Object.keys(this.categories)[0];
      },
      list(){return this.matching.filter(r=>r.phase===this.bucket);},
      current(){return this.list.find(r=>r.id===this.selected)||this.list[0];},
      channels(){return (this.current?.links||[]).filter(r=>r.chatKey);},
      currentChannel(){return this.channels.find(c=>c.chatKey===this.chatKey);},
      chatKey(){
        if(!this.connected)return null;
        if(this.communications)return this.current?.chatKey;
        if(this.panel==='chat')return this.thread||this.channels[0]?.chatKey;
        return null;
      },
      chatVersion(){return this.chatKey ? [this.chatKey,this.snapshot.generatedAt].join('/') : '';},
      timeline(){
        if(!this.current)return [];
        const events=[];
        const selected=new Set(this.current.links.flatMap(row=>row.events||[]));
        for(const e of this.snapshot.events){
          if(!selected.has(e.id)||e.result!=='verified'||!(timelineLabel[e.kind]||e.followup))continue;
          events.push({at:e.at,day:e.date,label:this.platforms[e.platform]+' '+(e.followup?'跟进':timelineLabel[e.kind])});
        }
        for(const r of this.current.links){
          if(r.lastInboundAt)events.push({at:r.lastInboundAt,label:this.platforms[r.platform]+' '+(r.recruiter||'HR')+' 回复了消息'});
          if(r.stage==='interview')events.push({at:r.stageAt,label:'收到面试邀约'});
        }
        const history=this.current.history||[];
        this.current.rounds.slice(0,-1).forEach((r,i)=>{
          if(!(r.date||r.note) || history.some(h=>h.round===i+1 && h.status==='passed'))return;
          events.push({day:r.date,label:[roundName(i+1),r.time,r.mode==='方式待确认'?'':r.mode,r.place].filter(Boolean).join('　'),note:r.note});
        });
        for(const h of history){
          const prefix=(h.round && this.current.rounds.length>1 && !['offer','accepted','onboarded','declined'].includes(h.status))?roundName(h.round)+' · ':'';
          const prior=h.status==='passed'&&h.round<this.current.rounds.length?this.current.rounds[h.round-1]:null;
          events.push({at:h.at,label:prefix+this.snapshot.interviewLabels[h.status],
            note:prior?[dayText(prior.date),prior.time,prior.place,prior.note].filter(Boolean).join('　'):''});
        }
        return events.map(e=>({...e,day:e.day||shortDate(e.at)}))
          .sort((a,b)=>(b.at||b.day||'').localeCompare(a.at||a.day||''))
          .map(e=>({...e,date:e.day?dayText(e.day):'日期待补'}));
      },
      candidates(){
        return this.records.filter(r=>r.company && !r.interview && !this.target?.links?.some(s=>s.key===r.key));
      },
      choices(){return this.candidates.filter(r=>(!this.from||r.sources.includes(this.from)) && matches(r,this.lookup)
        && (this.panel!=='link'||same(r,this.target)));},
      selectedRows(){return this.picks.map(k=>this.records.find(r=>r.id===k)).filter(Boolean);},
      otherSources(){return this.candidates.filter(r=>same(r,this.target));},
      possible(){
        return this.draft.company?[...this.meetings,...this.candidates].filter(r=>norm(r.company).includes(norm(this.draft.company))).slice(0,5):[];
      },
      modalName(){
        return ({add:'添加面试',link:'关联已有投递',edit:this.draft.phase==='done'?'登记面试结果':'更新面试',next:'安排'+roundName((this.target?.rounds.length||0)+1),chat:(this.current?.company||'')+'的聊天记录',result:'这轮面试怎么样？'})[this.panel];
      },
    },
    watch:{
      active(){this.clear();},
      communications(){this.clear();},
      query(){this.chosenGroup='';this.limit=40;this.selected=null;},
      platform(){this.chosenGroup='';this.limit=40;this.selected=null;},
      chatVersion:{immediate:true,handler(){this.loadChat(this.chatKey);}},
    },
    methods:{
      initial(row){return Array.from(row.company || row.role || '职')[0];},
      async loadChat(key){
        const seq=++this.sequence;
        this.messages=[];this.chatStatus='';
        if(!key||typeof fetch!=='function')return;
        this.chatStatus='正在读取会话…';
        try{
          const data=await window.JobTrailChats.request(key);
          if(seq!==this.sequence)return;
          this.messages=data.map(m=>({...m,stamp:m.sentAt?dateTime.format(new Date(m.sentAt)):m.dateLabel||''}));
          this.chatStatus='';
          this.$nextTick(()=>{const box=this.$el.querySelector('.bubbles');if(box)box.scrollTop=box.scrollHeight;});
        }catch(error){if(seq===this.sequence)this.chatStatus=error.message;}
      },
      clear(){this.selected=null;this.chosenGroup='';this.query='';this.platform='';this.drill=false;this.limit=40;this.notice='';},
      changeBucket(k){this.chosenGroup=k;this.selected=null;this.drill=false;this.limit=40;this.notice='';},
      async browse(row,chatKey){
        this.clear();await this.$nextTick();
        if(!row)return;
        const key=this.active?(row.id??row.recordKey):row.key;
        const item=this.cards.find(r=>r.id===key);
        if(!item)return;
        this.chosenGroup=item.phase;
        this.pick(item);
        if(this.active && this.connected && chatKey && this.channels.some(r=>r.chatKey===chatKey)){
          this.open('chat');
          this.thread=chatKey;
        }
      },
      pick(item){
        this.selected=item.id;this.drill=true;this.notice='';
        this.limit=Math.max(this.limit,this.list.indexOf(item)+1);
        this.$nextTick(()=>{
          const active=this.$el.querySelector('.queue [aria-pressed=true]');
          if(active&&active.offsetParent)active.scrollIntoView({block:'nearest'});
          else window.scrollTo(0,0);
        });
      },
      group(r){
        if(r.phase==='upcoming'){
          const d=last(r).date, today=dateAt(0);
          if(!d)return '时间待定';
          if(d<today)return '待补进展';
          return [today,dateAt(1)].includes(d)?relative(d)+'　'+dayText(d):dayText(d)+'　'+weekday(d);
        }
        if(r.lifecycle && !isInterview(r))return r.lifecycle.label;
        return ({done:'已结束的面试',waiting:'等面试反馈',offer:'录用通知',reply:'待处理来信',sent:'等待对方回复',follow:'已到跟进时间',archive:'已结束的沟通'})[r.phase];
      },
      headline(r){
        if(!isInterview(r)){
          if(r.phase==='opportunity')return r.needsReply?'待回复':r.lifecycle.phase==='chat'?'已开聊':'待核对';
          if(r.lifecycle)return r.lifecycle.label;
          if(r.phase==='reply')return '新来信';
          if(r.phase==='follow')return '可跟进';
          if(r.phase==='archive')return ({rejected:'明确拒绝',unanswered:'长期未回复'})[r.currentStage]||'已归档';
          if(r.stage==='talking')return '沟通中';
          if(r.applied||r.resumeSent)return '已投递';
          return r.contacted?'已开聊':'待核实';
        }
        if(r.status==='interview')return '邀约待确认';
        if(r.status==='needs_review')return '结果待补录';
        const n=roundName(r.rounds.length);
        return ({upcoming:last(r)?.time||'待定',waiting:n+'结束',done:r.result||'待补录',offer:r.accepted?'已接受':'待决定',reply:'新来信',sent:'已投递',follow:'可跟进',archive:'已归档'})[r.phase];
      },
      tail(r){
        if(r.phase==='upcoming')return roundName(r.rounds.length);
        if(r.phase==='waiting')return dayText(last(r).date);
        return r.sources[0]||'手动添加';
      },


      async change(action,row=this.current){
        if(this.saving || !row)return;
        this.error='';
        this.saving=true;
        try{
          const res=await fetch('./api/record',{method:'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({key:row.key,action,messageKey:row.messageKey,stageAt:row.stageAt,clarifying:!row.clarifying,archived:row.currentStage!=='archived'})});
          const data=await res.json();
          if(!res.ok)throw new Error(data.error);
          this.$emit('saved',data);
          if(this.panel==='chat')this.$refs.modal.close();
          else{this.drill=false;this.selected=null;}
          if(action==='clarify'){
            this.chosenGroup=row.clarifying?'archive':'clarify';
            this.selected=row.key;
            this.notice=row.clarifying?'已移回已结束。':'已标为待澄清，原始回复保留在记录中。';
            return;
          }
          this.notice=action==='handled'?'已标记处理，没有发送消息。':row.currentStage==='archived'?'已恢复沟通。':'已归档这个岗位。';
        }catch(error){if(this.panel)this.error=error.message;else this.notice=error.message;}
        finally{this.saving=false;}
      },
      open(name){
        this.notice='';this.error='';this.panel=name;
        if(name==='chat')this.thread=this.channels[0]?.chatKey;
        this.$nextTick(()=>{
          const el=this.$refs.modal;
          if(!el.open)el.showModal();
          el.querySelector('.sheet-body')?.scrollTo(0,0);
          el.querySelector('.modal-title')?.focus({preventScroll:true});
        });
      },
      close(){if(!this.saving)this.$refs.modal.close();},
      editRecord(record){
        const existing=this.meetings.find(r=>r.links.some(link=>link.key===record.key));
        if(existing){this.$emit('locate',existing.raw);return;}
        const item=this.records.find(r=>r.key===record.key);
        if(item)this.add(item);
      },
      add(r=null){
        this.target=r;this.fixed=!!r;this.manual=!r&&!this.records.length;this.extras=false;this.lookup='';this.from='';this.picks=r?[r.id]:[];
        this.draft=blank();this.earlier=[];this.open('add');
      },
      choose(r,event){
        this.error='';
        if(this.picks.includes(r.id)){this.picks=this.picks.filter(id=>id!==r.id);return;}
        if(this.selectedRows.some(selected=>!same(selected,r))){
          if(event)event.target.checked=false;
          this.error='仅可合并公司、岗位和城市一致的投递。要换岗位，请先取消已选项。';
        }else this.picks.push(r.id);
      },
      useMatch(r){
        if(isInterview(r)){this.close();this.$emit('locate',r.raw);return;}
        this.manual=false;this.from='';this.lookup=r.company;this.picks=[r.id];this.error='';
      },

      prepare(){
        const r=this.current;
        this.target=r;
        this.draft={...blank(),...last(r),company:r.company,role:r.role,phase:r.phase,result:r.result,accepted:r.accepted};
        this.earlier=r.rounds.slice(0,-1).map(copyRound);
      },
      edit(){this.prepare();this.open('edit');},
      nextRound(){
        this.target=this.current;this.earlier=this.current.rounds.map(copyRound);
        this.draft=blank();this.open('next');
      },
      closeOutcome(){this.edit();this.draft.phase='done';this.draft.result=this.current.phase==='offer'?'我已拒绝':'';},
      linkMore(){this.prepare();this.from='';this.lookup='';this.picks=[];this.open('link');},
      accept(){
        if(this.current.accepted){this.edit();this.draft.phase='done';this.draft.result='已入职';}
        else{this.prepare();this.draft.accepted=true;this.save('advance');}
      },
      move(phase){this.prepare();this.draft.phase=phase;this.save('advance');},
      async save(kind){
        if(this.saving)return;
        this.error='';
        const d=this.draft, mode=kind==='advance'?'advance':this.panel;
        const adding=mode==='add', linking=mode==='link', manual=adding&&this.manual;
        const prior=adding?null:this.target.raw;
        const keys=adding?manual?[]:this.picks:linking?[...this.picks]:[];
        if((linking||(adding&&!manual))&&!keys.length){this.error='请先选择一条投递。';return;}
        if(manual&&!d.company){this.error='请填写公司名称。';return;}
        if(prior&&!prior.id&&prior.recordKey)keys.unshift(prior.recordKey);
        let status=d.phase==='done'?statusByResult[d.result]:d.phase==='offer'?(d.accepted?'accepted':'offer'):
          d.phase==='waiting'?'awaiting_result':'scheduled';
        if(linking||((mode==='edit')&&['passed','interviewing','needs_review'].includes(prior?.status)&&this.target.phase===d.phase))status=prior.status;
        if(!status){this.error='请选择结束原因。';return;}
        const earlier=adding?Array.from({length:d.round-1},()=>({})):this.earlier;
        const body={id:prior?.id,version:prior?.version,recordKeys:keys,status,rounds:[...earlier,round(d)]};
        if(manual || (mode==='edit' && prior.id && !prior.linked))Object.assign(body,{company:d.company,title:d.role});
        this.saving=true;
        try{
          const res=await fetch('./api/interview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
          const {savedInterviewId,...snapshot}=await res.json();
          if(!res.ok)throw new Error(snapshot.error);
          if(this.$refs.modal.open)this.$refs.modal.close();
          this.$emit('saved',snapshot);
          this.$emit('locate',snapshot.interviews.find(r=>r.id===savedInterviewId));
        }catch(error){
          if(this.$refs.modal.open)this.error=error.message;
          else this.notice=error.message||'保存失败，请刷新后重试。';
        }finally{this.saving=false;}
      },
    },
    template:`
<div class="journey" v-show="active||communications||panel">
  <template v-if="active||communications">
    <div class="titlebar">
      <h1>{{ active?'面试与 Offer':'投递与沟通' }}</h1>
      <div class="tools">
        <label class="search">
          <glyph name="search"></glyph><input type="search" v-model.trim="query" :placeholder="page==='apply'?'搜索公司、岗位或 HR':'搜索公司或岗位'" aria-label="搜索公司或岗位">
        </label>
        <button v-if="active && connected" aria-label="添加面试记录" class="primary" @click="add()"><glyph name="plus"></glyph>添加面试</button>
        <button v-if="communications && connected" class="secondary" @click="$emit('chats')"><glyph name="chat"></glyph>聊天目录</button>
        <button v-if="communications" class="secondary" @click="$emit('records')">全部明细</button>
      </div>
    </div>

      <div class="tabs" role="group" :aria-label="page==='apply'?'投递分类':'面试分类'">
        <button v-for="(label,key) in categories" :key="key" :aria-pressed="bucket===key" @click="changeBucket(key)">
          {{ label }} <span>{{ matching.filter(r=>r.phase===key).length }}</span>
        </button>
        <span class="spacer"></span>
        <select v-model="platform" aria-label="筛选平台" class="plain-select"><option value="">全部来源</option><option v-for="p in availablePlatforms">{{p}}</option></select>
      </div>
      <p v-if="notice" role="status" class="status-line">{{ notice }}</p>
      <p v-if="communications && bucket==='opportunity'" class="hint archive-hint">正在查看机会池里的会话。发出简历后，岗位会进入投递与沟通。</p>
      <section v-if="current" class="desk" :class="{drill}">
        <div class="queue" aria-label="公司列表">
          <template v-for="(item,i) in list.slice(0,limit)" :key="item.id">
            <h3 v-if="!i||group(item)!==group(list[i-1])">{{ group(item) }}</h3>
            <button class="row" :aria-pressed="current===item" @click="pick(item)">
              <span class="monogram" :class="item.platform" aria-hidden="true">{{ initial(item) }}</span>
              <span class="rowcopy"><strong>{{ item.company || '公司待核实' }}</strong><span>{{ item.role || '岗位待补' }}</span></span>
              <span class="meta"><b>{{ headline(item) }}</b><small>{{ tail(item) }}</small></span>
            </button>
          </template>
          <button v-if="limit<list.length" class="text more" @click="limit+=40">显示更多</button>
        </div>
        <article class="case-detail" :key="current.id">
          <button class="back text" @click="drill=false"><glyph name="left"></glyph>返回列表</button>
          <div class="detail-head">
            <div><h2>{{ current.company || '公司待核实' }}</h2><p>{{ current.role || '岗位待补' }}<template v-if="current.city">　<span>{{ current.city }}</span></template></p></div>
            <button v-if="active && connected && channels.length" class="secondary slim" @click="open('chat')"><glyph name="chat"></glyph>聊天记录</button>
          </div>
          <template v-if="page==='interviews'">
            <section v-if="bucket==='upcoming'" class="ticket">
              <div class="ticket-date">
                <span>{{ last(current).date ? +last(current).date.slice(5,7)+' 月' : '日期' }}</span>
                <b :class="{undated: !last(current).date}">{{ last(current).date ? +last(current).date.slice(-2) : '待定' }}</b>
              </div>
              <div class="ticket-info">
                <strong>{{ roundName(current.rounds.length) }}<i></i>{{ last(current).date ? relative(last(current).date)+' '+(last(current).time||'时间待定') : '待确认时间' }}</strong>
                <span><glyph :name="modeIcon[last(current).mode]"></glyph>{{ last(current).mode }}<template v-if="last(current).place">　{{ last(current).place }}</template></span>
              </div>
              <button v-if="connected" class="text" @click="edit()"><glyph name="edit"></glyph>修改安排</button>
            </section>
            <section v-else class="result-box" :class="bucket">
              <glyph :name="bucket==='waiting'?'clock':bucket==='offer'?'gift':'check'"></glyph>
              <div><strong>{{ headline(current) }}</strong>
                <p v-if="bucket==='waiting' && current.status!=='needs_review'"><template v-if="last(current).date">{{ dayText(last(current).date) }}已面试。</template>有反馈后直接记录下一步。</p>
                <p v-if="bucket==='offer'">{{ current.accepted?'入职后，点「确认入职」结束这次求职。':'可以先记下薪酬和答复期限，再决定是否接受。' }}</p>
                <p v-if="bucket==='done'">{{ skip(current)?'以后在各平台找岗位时，都会跳过这家公司。':current.result==='已入职'?'这份工作已经入职。':'结果待确认，原有去重设置保持不变。' }}</p>
              </div>
              <button v-if="connected" class="text" @click="edit()"><glyph name="edit"></glyph>{{ bucket==='done'?'更正结果':'编辑' }}</button>
            </section>
            <div class="annotation" v-if="last(current).note || current.hr">
              <p v-if="current.hr"><glyph name="user"></glyph>{{ current.hr }}<span v-if="current.hr">招聘联系人</span></p>
              <p v-if="last(current).note"><glyph name="note"></glyph>{{ last(current).note }}</p>
            </div>
            <div class="actions" v-if="connected && bucket!=='done'">
              <template v-if="bucket==='upcoming'">
                <button class="primary" @click="move('waiting')"><glyph name="check"></glyph>已面完，等结果</button>
                <button class="secondary" @click="open('result')">直接记结果</button>
              </template>
              <template v-if="bucket==='waiting'">
                <button class="primary" @click="nextRound">安排下一轮</button>
                <button class="secondary" @click="move('offer')">收到 Offer</button>
              </template>
              <button v-if="bucket==='offer'" class="primary" @click="accept">{{ current.accepted?'确认入职':'接受 Offer' }}</button>
              <button v-if="bucket!=='upcoming'" class="text quiet" @click="closeOutcome">{{ bucket==='offer'?'拒绝 Offer':'结束流程' }}</button>
            </div>
          </template>
          <template v-else>
            <div class="comm-state"><glyph name="chat"></glyph>{{ current.hr || 'HR' }}<span>{{ current.sources.join('、') }}</span></div>
            <div class="bubbles" v-if="connected && current.chatKey">
              <conversation :messages="messages" :status="chatStatus"></conversation>
            </div>
            <p v-else class="hint">{{connected?'暂无已关联的聊天记录。同步 HR 来信后可在这里查看。':'请打开本地看板查看聊天。'}}</p>
            <p v-if="current.stageProof" class="hint">{{ current.stageProof }}</p>
            <p v-if="current.followupCount || current.followupReady" class="hint">已跟进 {{current.followupCount}} 次　{{current.followupReason || '可在求职对话中指定这家公司，请助手跟进。'}}</p>
            <div class="actions">
              <button v-if="connected && current.company" class="primary" @click="editRecord(current.raw)"><glyph name="calendar"></glyph>约面试</button>
              <button v-if="connected && current.needsReply" class="secondary" :disabled="saving || !!chatStatus" @click="change('handled')">标记已处理</button>
              <button class="secondary" @click="$emit('detail',current.raw)">投递详情</button>
              <button v-if="connected && current.currentStage==='rejected'" class="secondary" :disabled="saving" @click="change('clarify')">{{current.clarifying?'移回已结束':'标为待澄清'}}</button>
              <button v-else-if="connected && (bucket!=='archive'||current.currentStage==='archived')" class="text quiet" @click="change('archive')">{{bucket==='archive'?'恢复沟通':'结束沟通'}}</button>
            </div>
          </template>
          <section class="history">
            <div class="subhead"><h3>进展记录</h3>
              <button v-if="active && connected" class="text" @click="linkMore"><glyph name="link"></glyph>关联投递</button>
            </div>
            <div class="sources" v-if="page==='interviews'">
              <button v-for="r in current.links" class="text" :key="r.key" @click="$emit('detail',r)"><i class="platform-dot" :class="r.platform"></i>{{platforms[r.platform]}} · 投递详情</button>
              <small v-if="!current.sources.length">手动添加</small>
            </div>
            <div v-if="current.platformAppointments?.length" class="platform-appointments">
              <h4>BOSS 同步的面试安排</h4>
              <div v-for="item in current.platformAppointments" :key="item.jobId+'-'+item.date+'-'+item.time" class="platform-appointment">
                <strong>{{item.date}} {{item.time}} <span>{{ appointmentLabels[item.status] }}</span></strong>
                <small>{{item.mode}}<template v-if="item.place"> · {{item.place}}</template></small>
                <small v-if="item.recruiter">招聘联系人 {{item.recruiter}}</small>
                <a :href="item.jobUrl" target="_blank" rel="noopener noreferrer">岗位原文</a>
              </div>
              <p v-if="current.chatAssessment" class="hint">聊天核实依据 · {{current.chatAssessment.reason}}</p>
            </div>
            <ol>
              <li v-for="(e,i) in timeline" :key="i"><time>{{ e.date }}</time><div>{{ e.label }}<p v-if="e.note">{{ e.note }}</p></div></li>
            </ol>
          </section>
        </article>
      </section>
      <div class="blank" v-else>
        <glyph name="calendar"></glyph><h3>{{ query||platform?'没有符合筛选条件的记录':active&&!cards.length?'还没有面试记录':'当前筛选没有记录' }}</h3>
        <button class="text" v-if="query||platform" @click="query='';platform=''">清除筛选</button>
        <button class="text" v-else-if="page==='apply'" @click="$emit('jobs')">去找岗位</button>
        <p v-else-if="connected" class="hint">可以添加面试记录，或在「投递与沟通」里选择一个岗位约面试。</p>
      </div>
  </template>
  <dialog ref="modal" aria-labelledby="dialog-name" class="journey-modal" @cancel="saving && $event.preventDefault()" @close="panel=''" @click.self="close">
    <div class="sheet">
      <div class="modal-title" tabindex="-1"><h2 id="dialog-name">{{ modalName }}</h2><button class="icon-btn" aria-label="关闭" @click="close"><glyph name="x"></glyph></button></div>
      <form v-if="['add','edit','next','link'].includes(panel)" @submit.prevent="save()">
        <div class="sheet-body">
          <div v-if="panel==='add'&&!fixed" class="switch" role="group" aria-label="添加方式">
            <button type="button" :aria-pressed="!manual" @click="manual=false;error=''"><glyph name="link"></glyph>从投递选择</button>
            <button type="button" :aria-pressed="manual" @click="manual=true;error=''"><glyph name="edit"></glyph>手动输入</button>
          </div>
          <div class="identity" v-if="panel==='add'?fixed:panel!=='edit'||target.raw.linked">
            <span class="monogram" :class="target.platform">{{initial(target)}}</span><div><strong>{{target.company}}</strong><small>{{ target.role }}　{{target.sources.join('、')}}</small></div>
          </div>
          <div v-if="panel==='add'&&fixed&&otherSources.length" class="choices">
            <label v-for="r in otherSources" :key="r.id">
              <input type="checkbox" :checked="picks.includes(r.id)" @change="choose(r,$event)">
              <span>同时关联 {{r.sources.join('、')}} 的同一岗位<small>{{ r.company }}　{{ r.role }}</small></span>
            </label>
          </div>
          <template v-if="(panel==='add'&&manual)||(panel==='edit'&&!target.raw.linked)">
            <div class="pair">
              <label>公司名称<input v-model.trim="draft.company" placeholder="输入公司名称" required maxlength="70"></label>
              <label>岗位名称<input v-model.trim="draft.role" placeholder="可选" maxlength="80"></label>
            </div>
            <div v-if="panel==='add' && possible.length" class="matches">
              <p>找到同公司的记录，可以直接关联或查看。</p>
              <button type="button" v-for="r in possible" @click="useMatch(r)">{{r.company}}　{{r.role}}　{{r.sources.join('、')}} <b>{{ isInterview(r)?'查看':'关联' }}</b></button>
            </div>
          </template>
          <template v-if="(panel==='add'&&!fixed&&!manual)||panel==='link'">
            <div class="finder">
              <div class="chips" role="group" aria-label="选择招聘平台">
                <button type="button" v-for="p in ['',...Object.values(platforms)]" :aria-pressed="from===p" @click="from=p">{{p||'全部'}}</button>
              </div>
              <label class="search"><glyph name="search"></glyph><input type="search" v-model.trim="lookup" placeholder="搜索已投公司、岗位或 HR" aria-label="搜索已有投递"></label>
              <div class="choices">
                <label v-for="r in choices" :key="r.id" :class="{chosen:picks.includes(r.id)}">
                  <input type="checkbox" :value="r.id" :checked="picks.includes(r.id)" @change="choose(r,$event)"/>
                  <span><strong>{{ r.company }}</strong><small>{{ r.role }}　{{r.city}}</small></span>
                  <small><i class="platform-dot" :class="r.platform"></i>{{r.sources[0]}}</small>
                </label>
                <p v-if="!choices.length" class="hint">没有匹配的投递。可以切换平台或修改搜索词。</p>
              </div>
              <div class="picked" v-if="picks.length">
                <strong>{{ selectedRows[0].company }}</strong>
                <button type="button" v-for="r in selectedRows" @click="choose(r)" :aria-label="'移除'+r.sources[0]">{{r.sources[0]}}<glyph name="x"></glyph></button>
              </div>
              <p class="hint" v-if="picks.length>1">将保留各平台的投递和聊天，面试只记一次。</p>
              <p class="hint" v-else-if="panel==='link'">只关联这家公司的同一岗位。其他岗位会单独保留。</p>
              <p class="hint" v-else>同一岗位可跨平台勾选多条投递，合并成一次面试。</p>
            </div>
          </template>
          <template v-if="panel!=='link'">
            <div class="pair" v-if="panel!=='next'">
              <label>当前进展<select v-model="draft.phase"><option v-for="(name,key) in interview" :value="key">{{ name }}</option></select></label>
              <label v-if="draft.phase==='done'">结束原因<select v-model="draft.result" required><option value="" disabled>请选择</option><option v-for="s in outcomes">{{s}}</option></select></label>
              <label v-else-if="draft.phase==='offer'">决定<select v-model="draft.accepted"><option :value="false">考虑中</option><option :value="true">已接受，待入职</option></select></label>
              <label v-else-if="panel==='add'">面试轮次<select v-model="draft.round"><option v-for="i in 5" :value="i">{{roundName(i)}}</option></select></label>
              <label v-else>本轮<input :value="roundName(target.rounds.length)" readonly></label>
            </div>
            <template v-if="['upcoming','waiting'].includes(draft.phase)">
              <div class="pair">
                <label>面试日期 <small>可待定</small><input type="date" v-model="draft.date" :required="!!draft.time"></label>
                <label>时间<input type="time" v-model="draft.time"></label>
              </div>
              <button class="text expand" type="button" v-if="panel==='add'&&!fixed&&!manual" :aria-expanded="extras" @click="extras=!extras">
                <glyph :name="extras?'x':'plus'"></glyph>{{extras?'收起':'补充'}}面试方式、地点和备注
              </button>
            </template>
            <template v-if="extras||panel!=='add'||manual||fixed||['done','offer'].includes(draft.phase)">
              <div class="pair" v-if="['upcoming','waiting'].includes(draft.phase)">
                <label>面试方式<select v-model="draft.mode"><option v-for="(_,s) in modeIcon">{{s}}</option></select></label>
                <label>{{draft.mode==='现场面试'?'面试地点':draft.mode==='电话面试'?'联系号码':'会议平台或地点'}}<input v-model.trim="draft.place" placeholder="可选" maxlength="100"></label>
              </div>
              <label>{{panel==='next'?'下一轮备注':'备注'}}<textarea rows="2" v-model.trim="draft.note" :placeholder="draft.phase==='offer'?'薪资、答复期限、入职时间':'可记录准备事项、沟通要点或反馈'" maxlength="2000"></textarea></label>
            </template>
            <details v-for="(rnd,index) in earlier" :key="index" class="prior">
              <summary>{{roundName(index+1)}}　{{rnd.date}} {{rnd.time}}　修改记录</summary>
              <div class="pair"><label>日期<input type="date" v-model="rnd.date" :required="!!rnd.time"></label><label>时间<input type="time" v-model="rnd.time"></label></div>
              <label>本轮备注<textarea v-model="rnd.note" maxlength="2000"></textarea></label>
            </details>
            <p class="warn" v-if="draft.phase==='done'&&skip(draft)">保存后，各平台将跳过这家公司。可在「已结束」里更正。</p>
          </template>
        </div>
        <div class="sheet-foot"><small v-if="error" role="alert">{{error}}</small><span class="spacer"></span><button class="secondary" type="button" @click="close">取消</button>
          <button class="primary" type="submit" :disabled="saving">{{saving?'保存中…':panel==='link'?'确认关联':panel==='next'?'保存下一轮':panel==='add'&&!manual?'关联并保存':'保存'}}</button>
        </div>
      </form>
      <div v-else-if="panel==='result'" class="sheet-body result-actions"><p v-if="error" class="warn">{{error}}</p>
        <p>{{ current.company }}　{{ roundName(current.rounds.length) }}</p>
        <button class="secondary" @click="nextRound">通过了，安排下一轮<glyph name="right"></glyph></button>
        <button class="secondary" @click="move('offer')">收到 Offer<glyph name="right"></glyph></button>
        <button class="secondary" @click="closeOutcome">未通过或主动拒绝<glyph name="right"></glyph></button>
      </div>
      <div v-else-if="panel==='chat'" class="sheet-body">
        <div class="chips" v-if="channels.length>1"><button v-for="c in channels" :key="c.key" :aria-pressed="c.chatKey===thread" @click="thread=c.chatKey">{{platforms[c.platform]}}　{{c.recruiter}}</button></div>
        <div class="bubbles"><conversation :messages="messages" :status="chatStatus"></conversation></div>
        <p v-if="error" role="alert" class="warn">{{error}}</p>
        <div v-if="currentChannel?.needsReply" class="actions">
          <button class="secondary" :disabled="saving || !!chatStatus" @click="change('handled',currentChannel)">标记已处理</button>
          <small class="hint">只更新本地待办，不发送消息。</small>
        </div>
      </div>
    </div>
  </dialog>
</div>
    `,
  };
})();

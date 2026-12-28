/** 가짜 나이스 화면(eXBuilder6 흉내). 실제 나이스에 접속하지 않고 복무·출결 순서를 시험한다. */
import { createContext, runInContext } from 'node:vm';
import type { NeisPage } from '../../src/main/neis-work';

export interface FakeOpts {
  /** 승인요청 때 뜨는 확인창 글 */
  warn?: string;
  submitMsg?: string;
  submitAlert?: string;
  wrongPerson?: boolean;
  absent?: boolean;
  /** 상신 완료 알림이 뜨지 않음 */
  silent?: boolean;
  saveMsg?: string;
  saveAlert?: string;
  closed?: boolean;
  /** 이미 값이 있는 번호 */
  existing?: number;
  /** 칸을 누르면 옆 학생까지 바뀌는 고장 */
  spill?: boolean;
  /** 저장해도 반영되지 않음 */
  lost?: boolean;
}

const PAGE = String.raw`
var apps=[], log=[];
const ds=rows=>({rows,cols:null,getRowCount(){return this.rows.length},getValue(i,k){return this.rows[i][k]},setValue(i,k,v){this.rows[i][k]=v;this.rows[i].$s=2},clearData(){this.rows=[]},
  getColumnNames(){return this.cols},getRowState(i){return this.rows[i].$s||0},getRowStatedCount(s){return this.rows.filter(r=>r.$s===s).length},setRowStateAll(){this.rows.forEach(r=>{r.$s=0})}});
const ctl=x=>Object.assign({visible:true,enabled:true,value:'',text:''},x);
const mk=(id,c,host)=>{const a={app:{id},lookup:k=>c[k],getHostProperty:()=>host,close(){const i=apps.indexOf(a); if(i>=0)apps.splice(i,1)}};apps.push(a);return a};
var window=globalThis;
var cpr={core:{Platform:{INSTANCE:{getAllRunningAppInstances:()=>apps.slice()}}},data:{tabledata:{RowState:{UNCHANGED:0,INSERTED:1,UPDATED:2}}},
  events:{CItemEvent:function(t,o){Object.assign(this,o)},CGridMouseEvent:function(t,o){Object.assign(this,o)}}};
const dlg=(kind,msg,ok)=>{const c={optMsg:{value:msg}};const a=mk('app/cmn/'+kind,c);c.btnConfirm={click(){a.close();ok&&ok()}};c.btnCancel={click(){a.close();log.push('cancel')}}};
const L='edu/ga/srv/mym/mm/srv_mymmm00_m00', F='edu/ga/srv/mym/mm/srv_mymmm00_p00', T='edu/sw/mis/srg/aa/mis_srgaa02_m02';

/* 복무 */
const openLeave=()=>{const list=ds([]); mk(L,{dtiWorkYmdFrom:ctl({}),dtiWorkYmdTo:ctl({}),dsMain:list,btnAply:{click:openForm},
  btnSearch:{click(){list.rows=log.includes('submitted')?[{workSittnSclfCd:sub.kind,bgngYmd:sub.from,endYmd:sub.to,bgngHm:sub.h+sub.m,prgStsNm:'결재중'}]:[]}}})};
var sub={}; var draftApp;
const openForm=()=>{const f={}; for(const k of ['cmbWorkSittnLclfCd','cmbWorkSittnSclfCd']) f[k]=ctl({getItemCount:()=>9,getItems:()=>['W01','W02','W0104','W0101','W0201'].map(value=>({value}))});
  for(const k of ['dtiWorkYmdFrom','dtiWorkYmdTo','cmbBgngH','cmbBgngM','cmbEndH','cmbEndM','ipbWorkSittnRsnCn','cmbAvAplyScCd','nbeWorkSittnDdTtl','nbeWorkSittnHrTtl','nbeWorkSittnMTtl']) f[k]=ctl({}); 
  for(const k in f) { delete f[k].text; }
  const form=mk(F,f); f.btnCancel={click(){form.close();log.push('formClosed')}};
  const draft=()=>{const san=ds([{userNm:'기안자'}]);
    draftApp=mk('edu/cm/wam/woa/pm/wam_woapm07_p00',{dsSancr:san,btnDrft:ctl({click(){log.push('drft');dlg('confirm',o.submitMsg||'상신 하시겠습니까?',()=>{log.push('submitted');sub={kind:f.cmbWorkSittnSclfCd.value,from:f.dtiWorkYmdFrom.value,to:f.dtiWorkYmdTo.value,h:f.cmbBgngH.value,m:f.cmbBgngM.value};
       if(!o.silent)dlg('alert',o.submitAlert||'상신을 완료하였습니다.',()=>{draftApp.close()})})}}),
     btnSelectMySancr:{click(){const list=ds([{snclnNm:'기본결재선',snclnNo:'1'},{snclnNm:'출장',snclnNo:'2'}]),M=ds([]),S={v:'',getValue(){return this.v}};
       const P=mk('edu/cm/wam/woa/pm/wam_woapm07_p02',{dsInvlSnclnList:list,dsMain:M,dmSearch:S,btnSearch:{click(){}},btnCancel:{click(){P.close()}},
        grd3:{clearSelection(){},selectRows(i){S.v=list.rows[i[0]].snclnNo;M.rows=[{atrzSeqSn:1,atrzScNm:'결재',sancrJbpsNm:'교감',sancrUserNm:'갑'+S.v}]}},
        btn4:{click(){san.rows=[san.rows[0],{userNm:o.wrongPerson?'을':M.rows[0].sancrUserNm,workSittnExpr:o.absent?'연가':''}];P.close()}}})}}},{unitWrkCd:'SRV',drftParam:[{}]})};
  f.btnAprvDmnd=ctl({click(){log.push('aprv'); o.warn?dlg('confirm',o.warn,draft):draft()}})};

/* 출결: 앞 5열(번호·이름 등) + 조회~종례 13칸 + 사유 */
const P13=['jo','p1','p2','p3','p4','p5','p6','p7','p8','p9','p10','jong','x'];
var server={}; [1,2,3].forEach(n=>server[n]={gb:n===o.existing?'질병결석':'',cells:n===o.existing?{jo:'/'}:{},rmk:''});
const NAME={'01':'질병결석','02':'미인정결석','03':'기타결석','11':'질병지각','21':'질병조퇴','31':'질병결과'};
const openAttend=()=>{const d=ds([]); d.cols=['grade','cls','clsNo','stuNm','totMax',...P13,'rmk','chulgyulGb'];
  const day={value:''},sm={v:'',getValue(){return this.v}},code=ctl({}),rmk=ctl({}),fin=v=>({getValue:()=>v});
  const load=()=>{sm.v=day.value; d.rows=Object.keys(server).map(n=>({clsNo:n,stuNm:'비밀이름'+n,totMax:7,...server[n].cells,rmk:server[n].rmk,chulgyulGb:server[n].gb,$s:0}))};
  const auth=t=>({getEmbeddedAppInstance:()=>({lookup:()=>({text:t})})});
  mk(T,{dsListDdAtte:d,udcswcdti1:{getEmbeddedAppInstance:()=>({lookup:()=>day})},btnSearch:{click:load},dmSearch:sm,udcswcauth3:auth('2학년'),udcswcauth4:auth('3반'),
   dmSelectDayAtteFinYn:fin(o.closed?'Y':'N'),dmSelectMonthAtteFinYn:fin('N'),cmbAtteScCd:code,atteRmkCnSlot:rmk,rdbClear:ctl({}),
   grdMain:{selectRows(){},dispatchEvent(e){const put=i=>{const g=NAME[code.value]; const col=d.cols[e.cellIndex+1]; d.setValue(i,col,'/'); d.setValue(i,'rmk',rmk.value); d.setValue(i,'chulgyulGb',g)}; put(e.rowIndex); if(o.spill)put((e.rowIndex+1)%3)}},
   btnSave:ctl({click(){dlg('confirm',o.saveMsg||'저장하시겠습니까?',()=>{log.push('saved'); if(!o.lost&&!o.saveAlert)d.rows.forEach(r=>{if(r.$s){server[r.clsNo]={gb:r.chulgyulGb,cells:Object.fromEntries(P13.filter(k=>r[k]).map(k=>[k,r[k]])),rmk:r.rmk}}}); d.setRowStateAll(0); dlg('alert',o.saveAlert||'저장했습니다.')})}})})};
var attend=T;
const items={AMCMC40043:openLeave,'002001_AMMIS40386':openAttend};
mk('app/com/main/Index',{snavMn:{getItems:()=>Object.keys(items).map(value=>({value})),dispatchEvent(e){items[e.item.value]()}},snavMyMn:{getItems:()=>[]}});
`;

export function fakeNeis(opts: FakeOpts = {}): NeisPage & { log(): string[]; server(): Record<string, { gb: string; rmk: string; cells: Record<string, string> }>; dirty(): number; seen: string[] } {
  const ctx = createContext({ o: opts });
  runInContext(PAGE, ctx);
  const seen: string[] = [];
  const js = (body: string, arg: unknown) => runInContext(`((x)=>{const A=id=>cpr.core.Platform.INSTANCE.getAllRunningAppInstances().filter(a=>a.app.id==id).pop();${body}})(${JSON.stringify(arg ?? null)})`, ctx) as unknown;
  const clone = (v: unknown) => (v === undefined ? undefined : (JSON.parse(JSON.stringify(v)) as unknown));
  return {
    run: async (body, arg) => {
      const r = clone(js(body, arg));
      seen.push(JSON.stringify(r) ?? '');
      return r;
    },
    front: async () => undefined,
    log: () => clone(runInContext('log', ctx)) as string[],
    server: () => clone(runInContext('server', ctx)) as never,
    dirty: () => runInContext("apps.find(a=>a.app.id===attend).lookup('dsListDdAtte').rows.filter(r=>r.$s).length", ctx) as number,
    seen,
  };
}

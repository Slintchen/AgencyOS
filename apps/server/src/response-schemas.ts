import {z} from 'zod';
import {characterPatchSchema,reportSchema,qualityIds} from './domain.js';
import {profileSchema,statsSchema,skillSchema,cocCatalog} from './coc7/rules.js';
import {npcInput} from './coc7/npc.js';
const importFieldKeys=['STR','CON','SIZ','DEX','APP','INT','POW','EDU','age','luck','hp','mp','san','occupationId'];
import {createInitialAbilities} from './initial-abilities.js';
export type Schema=Record<string,any>;
export const str:Schema={type:'string'},num:Schema={type:'number'},int:Schema={type:'integer'},bool:Schema={type:'boolean'};
export const date:Schema={type:'string',format:'date-time'},uuid:Schema={type:'string',format:'uuid'};
export const ref=(n:string):Schema=>({$ref:'#/components/schemas/'+n});
export const arr=(items:Schema):Schema=>({type:'array',items});
export const obj=(properties:Record<string,Schema>,required:string[]=[]):Schema=>({type:'object',properties,...(required.length?{required}:{}),additionalProperties:true});
export const nullable=(s:Schema):Schema=>({anyOf:[s,{type:'null'}]});
export const en=(...values:string[]):Schema=>({type:'string',enum:values});
const map=(s:Schema):Schema=>({type:'object',additionalProperties:s});
const json=(s:z.ZodType):Schema=>z.toJSONSchema(s,{io:'output',unrepresentable:'any'});
// Older stored NPCs and import previews may omit these newly introduced defaults.
const npcResponse=json(npcInput);
npcResponse.properties.weapons.items.required=npcResponse.properties.weapons.items.required.filter((k:string)=>!['ammo','malfunction','impale'].includes(k));
// Catalog structure is inferred from the actual public projection, never from private rulebook indexes.
function union(schemas:Schema[]):Schema{const unique=[...new Map(schemas.map(s=>[JSON.stringify(s),s])).values()];return unique.length===1?unique[0]:{anyOf:unique};}
export function infer(value:any):Schema{
  if(value===null)return {type:'null'};
  if(Array.isArray(value))return arr(value.length?union(value.map(infer)):ref('JsonValue'));
  if(typeof value==='object')return obj(Object.fromEntries(Object.entries(value).map(([k,v])=>[k,infer(v)])),Object.keys(value));
  return {type:typeof value==='number'?(Number.isInteger(value)?'integer':'number'):typeof value};
}
const fields=(names:string[],schema:Schema=str)=>Object.fromEntries(names.map(n=>[n,schema]));
const skill=json(skillSchema);
const patch=json(characterPatchSchema);
const taProperties={...patch.properties};delete taProperties.version;
const contact=obj({id:uuid,displayName:str,role:en('player','gm')},['id','displayName','role']);
const quote=obj(fields(['id','text','author']),['id','text','author']);
const rotation=obj({intervalMs:int,transitionMs:int,effect:str},['intervalMs','transitionMs','effect']);
const initial=await createInitialAbilities();
export const responseSchemas:Record<string,Schema>={
  JsonValue:{description:'Explicit recursive JSON value for user-defined dictionaries / rule data. No executable code.',anyOf:[{type:['string','number','boolean','null']},arr(ref('JsonValue')),map(ref('JsonValue'))]},
  User:{...contact,properties:{...contact.properties,email:{type:'string',format:'email'}},required:['id','displayName','role','email']},
  Contact:contact,
  Session:obj({token:{type:'string',description:'Opaque bearer token, not a JWT. Never log or decode.'},user:ref('User'),expiresAt:date},['token','user','expiresAt']),
  Protocol:obj({apiVersion:str,contractVersion:str,minimumClientContract:str,capabilities:arr(str),socketIo:obj({path:str,protocolVersion:int,engineIoVersion:int}),deprecationPolicy:str},['apiVersion','contractVersion','minimumClientContract','capabilities','socketIo','deprecationPolicy']),
  Health:obj({status:en('ok'),database:en('mongodb'),apiVersion:str},['status','database','apiVersion']),
  Catalog:infer(initial.catalog),CocCatalog:infer(cocCatalog),
  Quote:quote,QuoteCatalog:obj({items:arr(quote),rotation},['items','rotation']),RandomQuote:obj({quote,rotation},['quote','rotation']),
  Character:obj({...taProperties,id:uuid,ownerId:uuid,ownerName:str,version:int,createdAt:date,updatedAt:date,timeSpent:int,timeBudget:int,peekCount:int,
    growthEvents:arr(obj({id:str,kind:en('time','reward'),track:en('competency','reality','anomaly'),position:int,struck:arr(obj({track:str,position:int})),actorId:uuid,missionId:uuid,at:date})),
    timeAllocationIds:arr(uuid),peekReads:arr(obj({id:uuid,code:str,count:int,commendations:int,demerits:int,at:date}))},['id','ownerId','name','version','qualities','workLife']),
  QaSpend:obj({operationId:uuid,character:ref('Character'),alreadyApplied:bool},['operationId','character','alreadyApplied']),
  Mission:obj({id:uuid,...fields(['code','name','type','summary','createdBy','status']),scheduledAt:date,capacity:int,participantIds:arr(uuid),participants:arr(obj({id:uuid,displayName:str},['id','displayName'])),roomId:nullable(uuid),createdAt:date,updatedAt:date,completedAt:date,finalizedAt:date,finalGrade:str,
    gmNotes:{...str,description:'GM REST projection only; absent from player replies and broadcasts.'},chaos:{...int,description:'GM REST projection only.'},chaosAtEnd:nullable(int),settlement:obj({outcome:str,reportQuality:str,finalGrade:str,looseEnds:int})},['id','status','participantIds','participants','roomId']),
  Report:obj({...json(reportSchema).properties,id:uuid,missionId:uuid,playerId:uuid,playerName:str,reviewStatus:en('submitted','approved','changes_requested'),reviewNote:str,submittedAt:date,reviewedAt:date},['id','missionId','playerId','reviewStatus','submittedAt']),
  Roll:obj({dice:{...arr(int),minItems:6,maxItems:6},adjustedDice:arr(int),...fields(['threes','effectiveThrees','extraThrees','chaos','burnout'],int),triscendence:bool,success:bool,purpose:en('ability','ask_the_agency','direct_conflict'),quality:nullable(en(...qualityIds)),...fields(['label','algorithm','resolution','abilityId','abilityName','abilitySourceReference','abilityExtraCondition','abilityExtraEffect']),adjustments:arr(obj({dieIndex:int,from:int,to:{const:3,type:'integer'},chaosDelta:int,at:date}))},['dice','purpose','effectiveThrees','success']),
  Message:obj({id:str,roomId:uuid,senderId:str,senderName:str,kind:en('text','image','roll','system'),text:str,mediaId:uuid,createdAt:date,roll:ref('Roll')},['id','roomId','kind','text','createdAt']),
  Room:obj({id:uuid,mission:ref('Mission'),participants:arr(obj({id:uuid,displayName:str})),rollCount:int,qaRemaining:nullable(map(int)),unlimitedQa:bool},['id','mission','participants','rollCount']),
  MessagePage:obj({items:arr(ref('Message')),cursor:nullable(str)},['items','cursor']),
  Media:obj({id:uuid,mimeType:str,size:int,url:str},['id','mimeType','size','url']),
  Announcement:obj({id:uuid,title:str,content:str,level:en('normal','important'),author:obj({id:uuid,displayName:str}),createdAt:date},['id','title','content','level','author','createdAt']),
  Mail:obj({id:uuid,sender:contact,recipients:arr(contact),audience:en('selected','all'),subject:str,body:str,createdAt:date,isRead:bool},['id','sender','recipients','audience','subject','createdAt','isRead']),
  Notification:obj({id:uuid,kind:en('mail','announcement'),sourceId:uuid,title:str,actor:obj({id:uuid,displayName:str},['id','displayName']),level:nullable(en('important','normal')),createdAt:date},['id','kind','sourceId','title','actor','level','createdAt']),
  Assets:obj({...fields(['label','description','residence','travel','era','currency','assetDescription']),credit:int,tier:int,threshold:int,cash:nullable({type:['number','string']}),assets:nullable({type:['number','string']}),spending:nullable({type:['number','string']}),custom:bool},['credit','tier','era','cash','assets','spending','custom']),
  Weapon:obj({...fields(['id','type','skill','damage','range','attacks','ammo','malfunction','eras','price','source','name','damageFormula']),slot:int,impale:bool,customized:bool,skillId:nullable(str),success:nullable(num),hard:nullable(int),extreme:nullable(int),skillChoices:arr(obj({id:str,label:str,value:num})),invalidSkill:bool},['id','name','slot','customized','damage','damageFormula','success']),
  Profile:json(profileSchema),Stats:obj(fields(['STR','CON','SIZ','DEX','APP','INT','POW','EDU'],int),['STR','CON','SIZ','DEX','APP','INT','POW','EDU']),
  Ammunition:map(obj({key:str,rounds:int,reserve:int,jammed:bool},['key','rounds','reserve'])),
  CombatStatus:obj({condition:en('normal','unconscious','dying','dead'),major:bool},['condition','major']),
  CocCharacter:obj({ammunition:ref('Ammunition'),combatStatus:ref('CombatStatus'),id:uuid,ownerId:uuid,ownerName:str,profile:ref('Profile'),stats:ref('Stats'),method:en('random','point_buy'),provenance:en('server_random','manual','xlsx_self_declared'),occupationDisplay:str,importAudit:ref('ImportAudit'),generationRule:nullable(str),initialLuck:int,total:int,sourceHash:str,growth:map(num),masteredSkills:arr(str),version:int,createdAt:date,updatedAt:date,
    editAccess:obj({enrolled:bool,scenarioIds:arr(uuid)},['enrolled','scenarioIds']),resources:obj(fields(['hp','mp','san','luck'],num),['hp','mp','san','luck']),derived:obj({hpMax:int,mpMax:int,sanMax:int,build:int,damageBonus:str,move:int}),
    skills:arr(obj({...skill.properties,...fields(['name','nameCell','baseCell','specialtyCell','side','defaultSpecialty']),row:int,value:num,options:arr(obj({name:str,base:num}))},['id','specialty','base','growth','value'])),budget:obj(fields(['occupation','occupationMax','personal','personalMax'],num)),assets:ref('Assets'),weapons:arr(nullable(ref('Weapon'))),resourceHistory:arr(obj({at:date,actorId:uuid,actorName:str,reason:str,before:map(num),after:map(num)}))},['id','ownerId','profile','stats','version','skills','resources','editAccess','assets','weapons']),
  GenerationBatch:obj({id:uuid,generationRule:str,sets:{...arr(obj({stats:ref('Stats'),total:int},['stats','total'])),minItems:5,maxItems:5},luck:int,expiresAt:date},['id','sets','luck','expiresAt']),
  ImportPreview:obj({id:uuid,template:str,profile:ref('Profile'),stats:ref('Stats'),luck:int,resources:obj(fields(['hp','mp','san','luck'],num)),warnings:arr(str),missing:arr(ref('ImportField')),skillChecks:arr(ref('SkillCheck')),expiresAt:date},['id','profile','stats','warnings']),
  ImportField:{...obj({field:en(...importFieldKeys),label:str,kind:en('integer','occupation'),required:bool,min:int,max:int,sheetValue:str,hint:str,value:nullable({anyOf:[int,str]})},['field','label','kind','required','hint','value']),description:'A value the sheet did not provide. While value is null and required is true, the matching preview value is a placeholder (0, or age 15).'},
  SkillCheck:obj({level:en('error','notice'),code:str,message:str,skillIds:arr(str)},['level','code','message','skillIds']),
  ImportAudit:obj({template:str,filled:arr(obj({field:en(...importFieldKeys),label:str,source:en('manual','default'),value:str,sheetValue:str},['field','label','source','value'])),skillChecks:arr(ref('SkillCheck')),checkedAt:date},['template','filled','skillChecks','checkedAt']),
  Scenario:obj({id:uuid,keeperId:uuid,keeperName:str,...fields(['title','summary','keeperNotes','era','scheduledAt','recommendation']),startMode:en('scheduled','when_full','unscheduled','legacy'),scheduledFor:nullable(date),capacity:int,pointBuy:bool,pointCap:nullable(int),status:en('recruiting','active','completed'),version:int,createdAt:date,updatedAt:date,startedAt:date,endedAt:date,canStart:bool,participants:arr(obj({userId:uuid,displayName:str,characterId:uuid,characterName:str,currentCardVersion:int,review:obj({status:en('pending','approved','changes_requested'),cardVersion:int,note:str,reviewedAt:date})}))},['id','keeperId','status','participants','version']),
  CocRoom:obj({scenario:ref('Scenario'),characters:arr(ref('CocCharacter'))},['scenario','characters']),
  PercentileRoll:obj({combatId:uuid,attackId:uuid,malfunction:bool,growthEligible:bool,luck:obj({operationId:uuid,amount:int,originalValue:int},['operationId','amount','originalValue']),value:int,target:num,difficulty:en('regular','hard','extreme'),level:en('critical','extreme','hard','regular','failure','fumble'),label:str,success:bool,units:int,tens:arr(int),candidates:arr(int),bonus:int,kind:str,key:str,characterId:uuid,characterName:str,purpose:str},['value','target','success','level']),
  CustomDice:obj({kind:{const:'custom'},count:int,sides:int,results:arr(int),total:int,expression:str},['kind','count','sides','results','total','expression']),
  CombatWeapon:obj({slot:int,name:str,skill:int,damage:str,firearm:bool,manualOnly:bool,impale:bool,capacity:int,rounds:int,reserve:int,malfunction:int,key:str,jammed:bool},['slot','name','skill','damage','firearm','capacity','rounds','reserve']),
  CombatActor:obj({...fields(['key','kind','name','side','condition','db','defense']),id:uuid,ownerId:uuid,...fields(['dex','con','hp','hpMax','armor','dodge','aid','weapon','initiative','attacks','used','defenses','wound','aidWound','tie'],int),readyFirearm:bool,skipAttack:bool,major:bool,weapons:arr(ref('CombatWeapon'))},['key','kind','id','ownerId','name','side','dex','hp','hpMax','initiative','condition']),
  CombatOption:obj({key:str,id:uuid,kind:en('investigator','npc'),name:str,eligible:bool,reason:str,weapons:arr(ref('CombatWeapon'))},['key','id','kind','name','eligible']),
  Combat:obj({combatId:uuid,version:int,status:en('active','ended'),mode:en('manual','auto'),round:int,index:int,order:arr(str),autoPaused:bool,opening:obj({attacker:str,target:str,awareness:en('aware','unaware'),advantage:en('bonus','automatic')}),pending:nullable(obj({id:uuid,attacker:str,target:str,weapon:int,range:en('base','long','extreme','point_blank'),bonus:int,phase:en('response','luck'),defense:en('dodge','fight_back','dive','none'),attackRoll:ref('PercentileRoll'),defenseRoll:ref('PercentileRoll'),attackMessageId:uuid,defenseMessageId:uuid,confirmed:arr(str),automatic:bool},['id','attacker','target','phase','confirmed'])),actors:arr(ref('CombatActor')),updatedAt:date},['combatId','version','status','mode','round','order','index','actors','pending','updatedAt']),
  CocMessage:obj({updatedAt:date,retractedAt:date,retractedBy:uuid,npcId:uuid,characterId:uuid,id:uuid,scenarioId:uuid,userId:uuid,author:str,authorRole:en('gm','player'),presentation:en('bubble','narration'),kind:en('text','roll','image','system'),content:str,createdAt:date,roll:{anyOf:[ref('PercentileRoll'),ref('DamageRoll'),ref('CustomDice')]},visibility:{type:'string',enum:['keeper','table']},mimeType:str,imageUrl:str},['id','scenarioId','kind','content','createdAt']),
  Whisper:obj({updatedAt:date,retractedAt:date,retractedBy:uuid,id:uuid,scenarioId:uuid,senderId:uuid,recipientId:uuid,userId:uuid,author:str,recipientName:str,authorRole:en('gm','player'),presentation:{const:'bubble'},channel:{const:'whisper'},kind:en('text','roll','system'),content:str,roll:{anyOf:[ref('PercentileRoll'),ref('CustomDice')]},createdAt:date},['id','senderId','recipientId','channel','kind','content','createdAt']),
  DamageRoll:obj({kind:{const:'damage'},expression:str,total:int,details:arr(obj({term:str,dice:arr(int)})),npcId:uuid,characterName:str,label:str,purpose:str},['kind','expression','total','details']),
  Npc:obj({ammunition:ref('Ammunition'),combatStatus:ref('CombatStatus'),...npcResponse.properties,id:uuid,scenarioId:uuid,keeperId:uuid,version:int,createdAt:date,updatedAt:date},['id','name','stats','skills','weapons','version']),
  NpcPreview:obj({draft:{...npcResponse,properties:{...npcResponse.properties,name:{type:'string',maxLength:80}},required:['name','stats','skills','weapons']},warnings:arr(str),text:str,engine:str,available:bool}),
  Music:obj({scenarioId:uuid,version:int,tracks:arr(obj({id:uuid,songId:str,title:str})),currentId:nullable(uuid),playing:bool,loop:bool,position:num,startedAt:nullable(date),updatedAt:date,serverTime:date,provider:str,providerConfigured:bool,sourceRevision:str},['version','tracks','playing','position','serverTime','sourceRevision']),
  MusicAccount:obj({configured:bool,hasStored:bool,loggedIn:bool,expired:bool,reason:str,profile:nullable(obj({userId:str,nickname:str,vipType:int})),account:nullable(obj({userId:str,nickname:str,vipType:int})),updatedAt:date,checkedAt:date}),
  MusicSource:obj({songId:str,provider:str,url:str},['songId','provider','url']),
  ArchivePreview:obj({...fields(['id','title','category','categoryLabel','source','visibility','excerpt','heading']),path:arr(str),code:nullable(str),recommendedAfterFirstMission:bool,matchedTerms:arr(str)}),
  Archive:obj({...fields(['id','title','category','categoryLabel','source','visibility','markdown']),path:arr(str),code:nullable(str),recommendedAfterFirstMission:bool,headings:arr(str),sourceInfo:map(ref('JsonValue'))}),
  Document:obj({code:str,title:str,sourceCommit:nullable(str),sourceInfo:map(ref('JsonValue')),sections:arr(obj({sourceId:str,printedPages:nullable(str),markdown:str})),accessMode:en('peek','authorized'),penalty:ref('PeekPenalty')}),
  PeekPenalty:obj({count:int,commendations:int,demerits:int,tone:str,message:str}),
  DocumentAccess:obj({characterId:uuid,version:int,unlockedCodes:arr(str),documents:arr(obj({code:str,title:str,access:en('initial','track','privilege')})),peekableCodes:arr(str),peekCount:int,nextPeek:nullable(ref('PeekPenalty')),tracks:arr(obj({id:str,name:str,milestones:arr(obj({position:int,code:str,unlocked:bool,title:str}))}))}),
};
const preview=obj({id:uuid,...fields(['code','name','type','scheduledAt','status']),capacity:int,participantCount:int,roomId:nullable(uuid),joined:bool});
responseSchemas.OfflineSnapshot=obj({schemaVersion:{const:1},module:en('ta','coc7'),account:ref('User'),generatedAt:date,expiresAt:date,resources:arr(obj({path:en('/catalog','/coc7/catalog','/characters/me','/gm/characters','/missions','/coc7/characters','/coc7/scenarios'),value:{anyOf:[ref('Catalog'),ref('CocCatalog'),ref('Character'),arr(ref('Character')),arr(ref('CocCharacter')),arr(ref('OfflineBrief')),{type:'null'}]}},['path','value'])),policy:obj({readOnly:{const:true},clearOnLogout:{const:true},excluded:arr(str)},['readOnly','clearOnLogout','excluded'])},['schemaVersion','module','account','generatedAt','expiresAt','resources','policy']);
responseSchemas.OfflineBrief=obj({id:uuid,...fields(['code','name','title','type','summary','scheduledAt','status','keeperId','keeperName','era','recommendation']),roomId:nullable(uuid),capacity:int,participantCount:int,joined:bool,version:int,pointBuy:bool,pointCap:nullable(int),participants:arr(ref('JsonValue')),canStart:{const:false}},['id','status','summary']);
responseSchemas.Dashboard=obj({role:en('player','gm'),generatedAt:date,stats:obj(fields(['activeMissions','upcomingMissions','availableMissions','pendingReports','reportsInReview','totalMissions','pendingReviews','readySettlements','awaitingReportsMissions','unreadMail','pendingAnnouncements','employeeCount'],int)),
  character:nullable(obj({...fields(['id','name','codename','agencyTitle','agencyStanding','anomaly','reality','competency','anomalyName','realityName','competencyName']),...fields(['commendations','demerits','timeRemaining','qaCurrent','qaMax'],int),needsSetup:bool})),
  mail:obj({unreadCount:int,items:arr(obj({id:uuid,subject:str,sender:contact,createdAt:date}))}),announcements:obj({pendingCount:int,items:arr(obj({id:uuid,title:str,level:str,createdAt:date,acknowledged:bool}))}),missions:obj({active:arr(preview),upcoming:arr(preview),available:arr(preview)}),tasks:obj({reports:arr(obj({mission:preview,reviewStatus:str})),reviews:arr(obj({mission:preview,playerId:uuid,playerName:str,submittedAt:date})),settlements:arr(preview)})},['role','generatedAt','stats','character','mail','announcements','missions','tasks']);

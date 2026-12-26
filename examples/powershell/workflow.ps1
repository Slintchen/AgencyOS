# Creates disposable domain objects; run against an isolated test server, never a live campaign.
param([string]$BaseUrl=$env:AGENCY_API_BASE)
$ErrorActionPreference='Stop'
. "$PSScriptRoot/AgencyClient.ps1"
function Assert-Agency($Condition,[string]$Message){if(!$Condition){throw $Message}}
$gm=New-AgencyClient $BaseUrl
$player=New-AgencyClient $BaseUrl
$other=New-AgencyClient $BaseUrl
$checks=[System.Collections.Generic.List[string]]::new()
try{
  $protocol=Invoke-AgencyRequest $player GET '/protocol'
  Assert-Agency ($protocol.apiVersion -eq 'v1') 'Unsupported server protocol'
  $null=Connect-Agency $gm $env:AGENCY_GM_EMAIL $env:AGENCY_GM_PASSWORD
  $session=Invoke-AgencyRequest $player POST '/auth/register' @{email=$env:AGENCY_PLAYER_EMAIL;password=$env:AGENCY_PLAYER_PASSWORD;displayName='跨语言验证玩家'}
  $player.Token=$session.token
  $playerId=$session.user.id
  $null=Invoke-AgencyRequest $player POST '/auth/logout' @{}
  $null=Connect-Agency $player $env:AGENCY_PLAYER_EMAIL $env:AGENCY_PLAYER_PASSWORD
  $checks.Add('login: independent Bearer sessions for GM and player')
  if($protocol.capabilities -contains 'storage.scenario-shelf-v1'){
    $before=(Invoke-AgencyRequest $gm GET '/admin/settings').cloudEnabled
    try {
      $null=Invoke-AgencyRequest $gm PUT '/admin/cloud-storage' @{enabled=$true}
      $payload='{"id":"one","title":"Story","outline":"","appendix":"","library":[],"chapters":[{"id":"c","title":"Wake","resources":[],"blocks":[{"id":"b","kind":"公开描述","text":"Hi"}]}]}'
      $book=Invoke-AgencyRequest $player POST '/bookshelf' @{payload=$payload}
      $path="/bookshelf/$($book.id)"
      $copy=Invoke-AgencyRequest $player GET $path
      Assert-Agency ($copy.payload -eq $payload) 'Shelf mismatch'
      $null=Invoke-AgencyRequest $player PUT "$path/sharing" @{shared=$true;completed=$true;consent=$true;author='Sample';license='CC0';summary='Story'}
      $store=Invoke-AgencyRequest $gm GET '/scenario-store'
      Assert-Agency ($store.items.id -contains $book.id) 'Shared book missing'
      $null=Invoke-AgencyRequest $player PUT "$path/sharing" @{shared=$false}
      $null=Invoke-AgencyRequest $player DELETE $path
      $checks.Add('scenario shelf: upload, read, publish, withdraw and delete')
    }finally{$null=Invoke-AgencyRequest $gm PUT '/admin/cloud-storage' @{enabled=$before}}
  }
  if($protocol.capabilities -contains 'tokens.character-packs-v1'){
    $packs=Invoke-AgencyRequest $player GET '/character-packs'
    Assert-Agency ($packs.sharing -is [bool] -and $packs.ContainsKey('items')) 'Character pack catalog missing'
    $official=@($packs.items | Where-Object id -eq 'agencyos-64px')
    Assert-Agency ($official.Count -eq 1 -and $official[0].format -eq 'AgencyOS') 'Missing built-in AgencyOS-64px'
    $officialZip=Invoke-AgencyRequest $player GET '/character-packs/agencyos-64px' -AsBytes
    $digest=[Convert]::ToHexString([Security.Cryptography.SHA256]::HashData([byte[]]$officialZip)).ToLowerInvariant()
    Assert-Agency ($digest -eq $official[0].sha256) 'Built-in pack ZIP checksum differs'
    $reserved=$false
    try{$null=Invoke-AgencyRequest $gm DELETE '/admin/character-packs/agencyos-64px'}catch{
      if($_.Exception.Message -notmatch 'CHARPACK_RESERVED'){throw};$reserved=$true
    }
    Assert-Agency $reserved 'Built-in pack must not be removable'
    $denied=$false
    try{$null=Invoke-AgencyRequest $player PUT '/admin/character-packs/sharing' @{sharing=$packs.sharing}}catch{
      if($_.Exception.Message -notmatch 'GM_REQUIRED'){throw};$denied=$true
    }
    Assert-Agency $denied 'Only platform GMs may change pack sharing'
    $sample=[IO.File]::ReadAllBytes((Resolve-Path "$PSScriptRoot/../../apps/web/public/downloads/AgencyOS-64px-example.zip"))
    $installed=Send-AgencyFile $gm '/admin/character-packs' $sample 'example.zip'
    try{
      $zip=Invoke-AgencyRequest $player GET "/character-packs/$($installed.id)" -AsBytes
      Assert-Agency ($zip.Length -eq $installed.size -and $zip[0] -eq 80 -and $zip[1] -eq 75) 'Pack ZIP mismatch'
    }finally{$null=Invoke-AgencyRequest $gm DELETE "/admin/character-packs/$($installed.id)"}
    $checks.Add('character packs: authenticated list, GM upload/remove, binary download and sharing permission')
  }
  if($protocol.capabilities -contains 'admin.settings-v1'){
    $settings=Invoke-AgencyRequest $gm GET '/admin/settings'
    Assert-Agency ($settings.hosting.id -contains 'ta' -and $settings.hosting.id -contains 'coc7') 'Missing module hosting policies'
    $directory=Invoke-AgencyRequest $gm GET '/admin/users?role=player&limit=10'
    Assert-Agency ($playerId -in $directory.items.id) 'Admin directory missing player'
    $forbidden=$false
    try{$null=Invoke-AgencyRequest $player GET '/admin/settings'}catch{
      if($_.Exception.Message -notmatch 'GM_REQUIRED'){throw};$forbidden=$true
    }
    Assert-Agency $forbidden 'A player could read platform settings'
    $pack=@{format=1;id='client-demo';sdk='0.3.1';name='独立验证模块';version='1.0.0';tables=@{generic=@{}};dice=@{freeRolls=$true}}
    $bytes=[Text.Encoding]::UTF8.GetBytes(($pack|ConvertTo-Json -Depth 8 -Compress))
    $module=Send-AgencyFile $gm '/admin/modules' $bytes 'module.json'
    $policy=Invoke-AgencyRequest $gm PUT '/admin/hosting/client-demo' @{policy='peers'}
    Assert-Agency ($module.id -eq 'client-demo' -and $policy.enabled) 'Module installation or policy failed'
    $demo=Invoke-AgencyRequest $player POST '/tables' @{module=$module.id;title='独立验证开桌'}
    Assert-Agency $demo.access.host 'Peer hosting not effective'
    $checks.Add('settings: platform GM directory, player denial, declarative package and peer hosting')
  }
  if($protocol.capabilities -contains 'admin.sdk-packages-v1'){
    # A preview never invokes module code. Do not auto-confirm executable packages.
    $archive=[IO.MemoryStream]::new()
    try{
      $zip=[IO.Compression.ZipArchive]::new($archive,[IO.Compression.ZipArchiveMode]::Create,$true)
      try{
        $files=@{'module.json'='{"format":1,"id":"sdk-check","version":"1.0.0","sdk":"0.3.1","name":"Preview","entry":"index.mjs"}';'index.mjs'='export default {}'}
        foreach($key in $files.Keys){
          $stream=$zip.CreateEntry($key).Open()
          try{$content=[Text.Encoding]::UTF8.GetBytes($files[$key]);$stream.Write($content,0,$content.Length)}finally{$stream.Dispose()}
        }
      }finally{$zip.Dispose()}
      $preview=Send-AgencyFile $gm '/admin/modules' $archive.ToArray() 'sdk-check.zip'
      Assert-Agency ($preview.requiresTrust -and $preview.sha256.Length -eq 64 -and $preview.entry -eq 'index.mjs') 'Missing SDK consent prompt'
      $cancel=Invoke-AgencyRequest $gm DELETE "/admin/modules/previews/$($preview.previewId)"
      $after=Invoke-AgencyRequest $gm GET '/admin/settings'
      Assert-Agency ($cancel.cancelled -and 'sdk-check' -notin $after.sdkModules.id) 'Cancelled preview unexpectedly installed'
      $checks.Add('settings: executable ZIP requires confirmation and can be cancelled')
    }finally{$archive.Dispose()}
  }
  if($protocol.capabilities -contains 'auth.profile-v1'){
    $changed=Invoke-AgencyRequest $player PATCH '/auth/me' @{displayName='已更新的验证玩家';signature='仅使用公开 API'}
    $profile=Invoke-AgencyRequest $player GET '/auth/me'
    Assert-Agency ($changed.displayName -eq '已更新的验证玩家' -and $changed.signature -eq '仅使用公开 API' -and $profile.id -eq $playerId -and $profile.displayName -eq $changed.displayName -and $profile.signature -eq $changed.signature) 'Self profile was not persisted'
    $nextPassword=[Guid]::NewGuid().ToString('N')
    $rejected=$false
    try{
      $null=Invoke-AgencyRequest $player POST '/auth/password' @{currentPassword=[Guid]::NewGuid().ToString('N');newPassword=$nextPassword}
    }catch{
      if($_.Exception.Message -notmatch 'WRONG_CURRENT_PASSWORD'){throw}
      $rejected=$true
    }
    Assert-Agency $rejected 'Incorrect current password was accepted'
    $result=Invoke-AgencyRequest $player POST '/auth/password' @{currentPassword=$env:AGENCY_PLAYER_PASSWORD;newPassword=$nextPassword}
    $profile=Invoke-AgencyRequest $player GET '/auth/me'
    Assert-Agency ($result.changed -and $profile.id -eq $playerId) 'Password change invalidated the active session'
    $null=Connect-Agency $player $env:AGENCY_PLAYER_EMAIL $nextPassword
    $checks.Add('profile: nickname, signature, current-password verification and new login')
  }
  if($protocol.capabilities -contains 'ta.branches-v1'){
    $gmId=(Invoke-AgencyRequest $gm GET '/auth/me').id
    $hq=Invoke-AgencyRequest $gm GET '/ta/branches/hq'
    $null=Invoke-AgencyRequest $player POST '/ta/branches/join' @{invite=$hq.invite}
    $company=Invoke-AgencyRequest $player POST '/ta/branches' @{name='独立客户端分公司'}
    $staff=Invoke-AgencyRequest $gm POST '/ta/branches/join' @{invite=$company.invite}
    Assert-Agency ($company.manager -and !$staff.manager -and !$staff.invite) 'Branch roles did not remain local'
    $player.Http.DefaultRequestHeaders.Add('X-TA-Branch',$company.id)
    try{
      if($protocol.capabilities -contains 'ta.company-comms-v1'){
        $gm.Http.DefaultRequestHeaders.Add('X-TA-Branch',$company.id)
        try{
          $notice=Invoke-AgencyRequest $player POST '/announcements' @{operationId=[Guid]::NewGuid().ToString();level='important';title='第一天';content='欢迎归岗'}
          $note=Invoke-AgencyRequest $player POST '/mail' @{operationId=[Guid]::NewGuid().ToString();audience='all';subject='入职信';body='欢迎'}
          $summary=Invoke-AgencyRequest $gm GET '/ta/dashboard'
          Assert-Agency ($summary.mail.items[0].id -eq $note.id -and $summary.announcements.items[0].id -eq $notice.id) 'Company dashboard mismatch'
          $null=Invoke-AgencyRequest $gm POST "/announcements/$($notice.id)/acknowledge" @{}
          $checks.Add('TA company communications: local manager publishes and sends, employee acknowledges')
        }finally{$null=$gm.Http.DefaultRequestHeaders.Remove('X-TA-Branch')}
      }
      $local=Invoke-AgencyRequest $player GET '/ta/gm/characters'
      Assert-Agency ($local.Count -eq 1 -and $local[0].ownerId -eq $gmId) 'Branch employee book mismatch'
    }finally{$null=$player.Http.DefaultRequestHeaders.Remove('X-TA-Branch')}
    $checks.Add('TA companies: invitation, local GM, isolated employee cards')
  }
  $card=Invoke-AgencyRequest $player GET '/ta/characters/me'
  $catalog=Invoke-AgencyRequest $player GET '/ta/catalog'
  $card=Invoke-AgencyRequest $player PATCH '/ta/characters/me' @{version=$card.version;name='独立客户端特工';anomaly=$catalog.anomalies[0].id}
  Assert-Agency ($card.abilities.Count -eq 3) 'TA abilities not populated'
  $mission=Invoke-AgencyRequest $gm POST '/ta/missions' @{code='PS-'+[Guid]::NewGuid().ToString('N').Substring(0,14);name='跨语言流程验证';type='retrieval';scheduledAt=[DateTimeOffset]::UtcNow.ToString('o');summary='测试环境中的独立客户端协议验证';capacity=1}
  $m='/ta/missions/'+$mission.id
  $null=Invoke-AgencyRequest $player POST "$m/join" @{}
  $mission=Invoke-AgencyRequest $gm POST "$m/start" @{}
  $checks.Add('triangle: character creation/update, recruitment, join, start')
  if($protocol.capabilities -contains 'tables.features-v1'){
    $modules=(Invoke-AgencyRequest $player GET '/modules').modules
    $ta=($modules|Where-Object{$_.id -eq 'ta' -and $_.state -eq 'running'}).tables
    Assert-Agency (!$ta.generic -and !$ta.features.chat -and $ta.features.board -and !$ta.features.rulebooks -and !$ta.features.autoCombat) 'TA component declaration mismatch'
    $tools='/tables/'+$mission.id
    $locked=Invoke-AgencyRequest $gm PUT "$tools/board/lock" @{locked=$true}
    $board=Invoke-AgencyRequest $player GET "$tools/board"
    Assert-Agency ($board.locked -and $board.seq -eq $locked.seq) 'TA shared board state missing'
    $checks.Add('platform: TA mission board via table id, without generic table flow')
  }
  $r='/ta/rooms/'+$mission.roomId
  $message=Invoke-AgencyRequest $player POST "$r/messages" @{kind='text';text='来自非 JavaScript 客户端的消息'}
  $history=Invoke-AgencyRequest $gm GET "$r/messages"
  Assert-Agency ($message.id -in $history.items.id) 'TA chat missing'
  $roll=Invoke-AgencyRequest $player POST "$r/rolls" @{purpose='ask_the_agency';quality='professionalism';label='独立客户端请求现实修改'}
  Assert-Agency ($roll.roll.dice.Count -eq 6) 'Authoritative 6d4 missing'
  $null=Invoke-AgencyRequest $gm POST "$m/complete" @{}
  $null=Invoke-AgencyRequest $player PUT "$m/reports/me" @{outcome='captured';alias='测试异常';behavior='测试';focus='测试';domain='测试';reportedChaos=$roll.roll.chaos;looseEnds=0;objectives=@();narrative='完整流程验证报告'}
  $null=Invoke-AgencyRequest $gm PATCH "$m/reports/$playerId/review" @{status='approved';note='跨语言协议验证'}
  $final=Invoke-AgencyRequest $gm POST "$m/finalize" @{outcome='captured';reportQuality='complete';finalGrade='A';looseEnds=0}
  Assert-Agency ($final.status -eq 'completed') 'TA settlement missing'
  $export=Invoke-AgencyRequest $player GET "$r/export?format=txt" -AsText
  Assert-Agency ($export.Contains('非 JavaScript')) 'TA text export missing chat'
  $jsonExport=Invoke-AgencyRequest $player GET "$r/export?format=json"
  Assert-Agency ($jsonExport.mission.id -eq $mission.id -and $jsonExport.messages.Count -gt 0) 'TA JSON file export shape failed'
  $checks.Add('triangle: chat, server dice, end, report, review, settlement and file export')
  $letter=Invoke-AgencyRequest $gm POST '/mail' @{operationId=[Guid]::NewGuid().ToString();recipientIds=@($playerId);subject='跨语言通知验证';body='独立客户端读取通知'}
  $pending=Invoke-AgencyRequest $player GET '/notifications/pending'
  $note=@($pending.items|Where-Object{$_.kind -eq 'mail' -and $_.sourceId -eq $letter.id})
  Assert-Agency ($note.Count -eq 1 -and $note[0].title -eq '跨语言通知验证') 'Mail notification missing'
  $shown=Invoke-AgencyRequest $player POST '/notifications/delivered' @{ids=@($note[0].id)}
  Assert-Agency ($shown.delivered -eq 1) 'Notification delivery report failed'
  Assert-Agency (@((Invoke-AgencyRequest $player GET '/notifications/pending').items|Where-Object{$_.id -eq $note[0].id}).Count -eq 0) 'Shown notification still pending'
  $checks.Add('notifications: mail notification pending, delivery report')
  $catalog=Invoke-AgencyRequest $player GET '/coc7/catalog'
  $batch=Invoke-AgencyRequest $player POST '/coc7/generation-batches' @{}
  Assert-Agency ($batch.sets.Count -eq 5) 'Five sets missing'
  $weapons=@(@{typeId='unarmed';name='肉搏'},@{typeId='custom';name='团本平衡手枪';custom=@{skill='手枪';damage='2d3+db';range='10米';attacks='1';ammo='6';malfunction='100';impale=$true}},$null,$null,$null,$null)
  $card=Invoke-AgencyRequest $player POST '/coc7/characters' @{batchId=$batch.id;choice=0;method='random';profile=@{name='独立客户端调查员';age=25;occupationId=$catalog.occupations[0].id;backpack=@{items=@($null)*10;weapons=$weapons}}}
  Assert-Agency ($card.weapons[1].customized -and $card.weapons[1].damage -eq '2d3+db') 'Custom weapon contract failed'
  $scenario=Invoke-AgencyRequest $gm POST '/coc7/scenarios' @{title='跨语言调查验证';summary='独立客户端创建的调查';capacity=1;startMode='when_full'}
  $s='/coc7/scenarios/'+$scenario.id
  $null=Invoke-AgencyRequest $player POST "$s/join" @{characterId=$card.id}
  $null=Invoke-AgencyRequest $gm POST "$s/reviews/$playerId" @{characterId=$card.id;cardVersion=$card.version;decision='approved'}
  # A portrait changed after approval must not invalidate the review: the start below needs it.
  $png=[byte[]](@(137,80,78,71,13,10,26,10)+[Text.Encoding]::ASCII.GetBytes('independent-client-portrait'))
  $pictured=Send-AgencyFile $player "/coc7/characters/$($card.id)/portrait" $png 'portrait.png'
  Assert-Agency ($pictured.portrait.mimeType -eq 'image/png' -and $pictured.version -eq $card.version) 'Portrait upload changed the card version'
  $bytes=Invoke-AgencyRequest $gm GET "/coc7/characters/$($card.id)/portrait" -AsBytes
  Assert-Agency ([Convert]::ToBase64String($bytes) -eq [Convert]::ToBase64String($png)) 'Portrait bytes differ'
  $null=Invoke-AgencyRequest $gm POST "$s/start" @{}
  if($protocol.capabilities -contains 'tables.features-v1'){
    $coc=($modules|Where-Object{$_.id -eq 'coc7' -and $_.state -eq 'running'}).tables
    Assert-Agency (!$coc.generic -and !$coc.features.chat -and $coc.features.board -and !$coc.features.rulebooks -and $coc.features.autoCombat) 'CoC7 component declaration mismatch'
    $preset=(Invoke-AgencyRequest $player GET '/modules').npcLinePresets[0]
    Assert-Agency ($preset.lines.opening -and $preset.lines.halfHp -and $preset.lines.down -and $preset.lines.heal -and $preset.lines.attack) 'Missing line presets'
    $lines=$preset.lines
    $lines.opening='独立客户端自定义开场'
    $lines.down=''
    $actor=Invoke-AgencyRequest $gm POST "$s/npcs" @{name='引路人'; combatLines=$lines}
    Assert-Agency ($actor.combatLines.opening -eq $lines.opening -and $actor.combatLines.down -eq '') 'NPC dialogue round trip failed'
    foreach($id in @($scenario.id,$mission.id)){
      $disabled=$false
      try{$null=Invoke-AgencyRequest $gm GET "/tables/$id/rulebooks"}catch{
        if($_.Exception.Message -notmatch 'TABLE_RULEBOOKS_UNSUPPORTED'){throw}
        $disabled=$true
      }
      Assert-Agency $disabled 'Built-in room unexpectedly supports custom rulebooks'
    }
    $checks.Add('platform: CoC7 NPC lines, presets, silencing and both custom rulebook opt-outs')
  }
  $cleared=Invoke-AgencyRequest $player DELETE "/coc7/characters/$($card.id)/portrait"
  Assert-Agency ($null -eq $cleared.portrait) 'Portrait not removed'
  $checks.Add('coc7: server random batch, character/custom weapon, portrait upload/read/remove, join, current-card review and start')
  $message=Invoke-AgencyRequest $player POST "$s/messages" @{content='调查员的独立客户端消息'}
  $history=Invoke-AgencyRequest $gm GET "$s/messages"
  Assert-Agency ($message.id -in $history.items.id) 'CoC chat missing'
  $roll=Invoke-AgencyRequest $player POST "$s/rolls" @{kind='skill';key='right-34';purpose='检查门上的痕迹';difficulty='regular';bonus=0}
  Assert-Agency ($roll.roll.value -ge 1 -and $roll.roll.value -le 100) 'Percentile dice missing'
  $peers=Invoke-AgencyRequest $player GET "$s/whispers/peers"
  $whisper=Invoke-AgencyRequest $player POST "$s/whispers/$($scenario.keeperId)/messages" @{operationId=[Guid]::NewGuid().ToString();content='只发给守密人的协议验证'}
  $final=Invoke-AgencyRequest $gm POST "$s/end" @{}
  Assert-Agency ($final.status -eq 'completed') 'CoC end missing'
  $export=Invoke-AgencyRequest $player GET "$s/export" -AsText
  Assert-Agency ($export.Contains('只发给守密人')) 'Completed CoC private export missing'
  $checks.Add('coc7: public chat, server percentile dice, whisper, end and permitted private export')
  # Keep the unbound investigation above. The same keeper now launches a frozen CoC7 release.
  if ($protocol.capabilities -ccontains 'coc7.studio-handbook-v1') {
    $cocModule = $modules | Where-Object {$_.id -ceq 'coc7' -and $_.state -ceq 'running'}
    Assert-Agency (
      $cocModule.studio.launch -ceq 'module' -and $cocModule.capabilities -ccontains 'coc7.scenario-studio-v1' -and
      $cocModule.capabilities -ccontains 'coc7.studio-handbook-v1'
    ) 'CoC7 handbook missing its module launch declaration'
    $chapter = @{
      id=[Guid]::NewGuid().ToString(); title='雾港'; resources=@('guard','letter','key')
      text='潮声掩住了脚步。'; hostNotes='守密人私记'
    }
    $draft = Invoke-AgencyRequest $gm POST '/scenario-studio' @{
      module='coc7'; title='港口来信'; chapters=@($chapter)
      library=@(
        @{id='guard'; kind='人物'; name='看守'; detail='私稿中的内应'},
        @{id='letter'; kind='线索'; name='密信'; detail='独自赴约'},
        @{id='key'; kind='线索'; name='铜钥匙'; detail='刻着船锚'}
      )
    }
    $edition = Invoke-AgencyRequest $gm POST "/scenario-studio/$($draft.id)/releases" @{revision=$draft.revision}
    $bound = Invoke-AgencyRequest $gm POST '/coc7/scenarios' @{
      title='跨语言手册验证'; capacity=1; scenarioReleaseId=$edition.id; operationId=[Guid]::NewGuid().ToString()
    }
    Assert-Agency $bound.hasScenario 'CoC7 launched without its selected release'
    $s = "/coc7/scenarios/$($bound.id)"
    $t = "/tables/$($bound.id)"
    $currentCard = Invoke-AgencyRequest $player GET "/coc7/characters/$($card.id)"
    $null = Invoke-AgencyRequest $player POST "$s/join" @{characterId=$currentCard.id}
    $null = Invoke-AgencyRequest $gm POST "$s/reviews/$playerId" @{characterId=$currentCard.id;cardVersion=$currentCard.version;decision='approved'}
    $null = Invoke-AgencyRequest $gm POST "$s/start" @{}
    $progress = Invoke-AgencyRequest $gm GET "$t/scenario"
    Assert-Agency ($progress.release.id -ceq $edition.id -and $progress.chapter.id -ceq $chapter.id) 'Wrong CoC7 chapter'

    # Reuse the identical operation after a lost reply. Only the result ID is a receipt.
    function Invoke-HandbookAction($Action, $Fields, $IdKey) {
      $request = @{version=$progress.version; operationId=[Guid]::NewGuid().ToString(); confirm=$true} + $Fields
      $receipt = Invoke-AgencyRequest $gm POST "$s/studio/$Action" $request
      $retry = Invoke-AgencyRequest $gm POST "$s/studio/$Action" $request
      Assert-Agency (
        $receipt.Count -eq 1 -and ($receipt[$IdKey] -as [guid]) -and $retry[$IdKey] -ceq $receipt[$IdKey]
      ) "Invalid or unstable CoC7 $Action receipt"
      return $receipt[$IdKey]
    }
    $messageId = Invoke-HandbookAction 'narrate' @{} 'messageId'
    $npcId = Invoke-HandbookAction 'npcs' @{resourceId='guard'; mode='create'; name='守夜人'} 'npcId'
    $letterId = Invoke-HandbookAction 'clues' @{resourceId='letter'; audience='private'; recipientIds=@($playerId)} 'clueId'
    $keyId = Invoke-HandbookAction 'clues' @{resourceId='key'; audience='table'} 'clueId'
    $spoken = @((Invoke-AgencyRequest $player GET "$s/messages").items | Where-Object kind -CEQ 'text')
    Assert-Agency (
      $spoken.Count -eq 1 -and $spoken[0].id -ceq $messageId -and $spoken[0].presentation -ceq 'narration' -and
      $spoken[0].visibility -ceq 'table' -and $spoken[0].content -ceq $chapter.text
    ) 'Expected just one public narration, with no notes or handouts in chat'
    $actors = Invoke-AgencyRequest $gm GET "$s/npcs"
    $keeperView = Invoke-AgencyRequest $gm GET "$s/studio/resources"
    Assert-Agency (
      $actors.Count -eq 1 -and $actors[0].id -ceq $npcId -and $actors[0].name -ceq '守夜人' -and $actors[0].description -ceq '' -and
      $keeperView.npcs.Count -eq 1 -and $keeperView.npcs[0].npcId -ceq $npcId -and $keeperView.npcs[0].resourceId -ceq 'guard'
    ) 'CoC7 NPC binding did not resolve to one real NPC without private notes'
    $letter = @($keeperView.clues | Where-Object id -CEQ $letterId)[0]
    $key = @($keeperView.clues | Where-Object id -CEQ $keyId)[0]
    Assert-Agency (
      $keeperView.clues.Count -eq 2 -and $letter.resourceId -ceq 'letter' -and $letter.audience -ceq 'private' -and
      $letter.name -ceq '密信' -and $letter.detail -ceq '独自赴约' -and
      $letter.recipientIds.Count -eq 1 -and $letter.recipientIds[0] -ceq $playerId -and
      $key.resourceId -ceq 'key' -and $key.audience -ceq 'table' -and $key.name -ceq '铜钥匙' -and $key.detail -ceq '刻着船锚'
    ) 'CoC7 keeper handouts or recipients differ from the receipts'
    $visible = Invoke-AgencyRequest $player GET "$s/studio/resources"
    Assert-Agency ($visible.Count -eq 1 -and $visible.clues.Count -eq 2) 'Unexpected player handouts or NPC bindings'
    foreach ($clue in $letter,$key) {
      $copy = @($visible.clues | Where-Object id -CEQ $clue.id)[0]
      Assert-Agency (
        $copy.Count -eq 5 -and $copy.createdAt -and $copy.audience -ceq $clue.audience -and
        $copy.name -ceq $clue.name -and $copy.detail -ceq $clue.detail
      ) 'Player handout lost content or exposed source or recipient fields'
    }

    $check = 'coc7: frozen release, narration, NPC binding, private and table handouts, stable receipts and player projections'
    if ($cocModule.tables.features.board -and $protocol.capabilities -ccontains 'tables.board-v1' -and
        $protocol.capabilities -ccontains 'tables.board-put-once-v1') {
      $before = Invoke-AgencyRequest $gm GET "$t/board"
      Assert-Agency ($before.objects.Count -eq 0) 'Handouts automatically changed the board'
      # Separate confirmation: only the table handout becomes an ordinary card.
      $pin = @{id=$key.id; kind='card'; x=0; y=0; w=260; h=180; title=$key.name; body=$key.detail; color='#fef3c7'}
      $put = @{ops=@(@{op='put'; onlyIfAbsent=$true; object=$pin})}
      $added = Invoke-AgencyRequest $gm POST "$t/board/ops" $put
      Assert-Agency (
        $added.rejected.Count -eq 0 -and $added.objects.Count -eq 1 -and $added.objects[0].id -ceq $keyId -and
        $added.objects[0].kind -ceq 'card' -and $added.objects[0].body -ceq $key.detail
      ) 'Board insert did not return the table handout'
      $edited = Invoke-AgencyRequest $gm POST "$t/board/ops" @{ops=@(@{op='patch'; id=$keyId; set=@{body='已补记编号'}})}
      $duplicate = Invoke-AgencyRequest $gm POST "$t/board/ops" $put
      $board = Invoke-AgencyRequest $player GET "$t/board"
      Assert-Agency (
        $edited.rejected.Count -eq 0 -and $duplicate.rejected.Count -eq 1 -and $duplicate.rejected[0].code -ceq 'BOARD_OBJECT_EXISTS' -and
        $duplicate.rejected[0].id -ceq $keyId -and $duplicate.objects.Count -eq 0 -and $duplicate.seq -eq $edited.seq -and
        $board.objects.Count -eq 1 -and $board.objects[0].id -ceq $keyId -and $board.objects[0].title -ceq '铜钥匙' -and
        $board.objects[0].body -ceq '已补记编号'
      ) 'Duplicate board insertion overwrote the edit or exposed a private handout'
      $check += ', insert-only board card'
    }
    $null = Invoke-AgencyRequest $gm POST "$s/end" @{}
    $checks.Add($check)
  }
  # Generic tables: a rules module this client knows nothing about, played through platform
  # routes only. AGENCY_GENERIC_MODULE names the module to require; otherwise any running module
  # on the generic table flow with free rolls is used, and the stage is skipped if there is none.
  # A server before contract 1.10.0 has no /modules: the stage is skipped there (or fails when required).
  $generic=@()
  if($protocol.capabilities -contains 'modules.v1'){$generic=@((Invoke-AgencyRequest $player GET '/modules').modules|Where-Object{$_.state -eq 'running' -and $_.tables.generic -and $_.tables.chat -and $_.dice.freeRolls -and (!$env:AGENCY_GENERIC_MODULE -or $_.id -eq $env:AGENCY_GENERIC_MODULE)})}
  if($env:AGENCY_GENERIC_MODULE){Assert-Agency ($generic.Count -eq 1) "Generic module $($env:AGENCY_GENERIC_MODULE) is not running"}
  if($generic.Count -gt 0){
    $moduleId=$generic[0].id
    Assert-Agency ($protocol.capabilities -contains 'tables.generic-v1' -and $protocol.capabilities -contains 'tables.chat-v1') 'Generic table capabilities missing'
    $launchBody=@{module=$moduleId;title='跨语言通用桌';summary='独立客户端发起';password='independent-pw';operationId=[Guid]::NewGuid().ToString()}
    $studioEnabled=$protocol.capabilities -contains 'tables.scenario-studio-v1' -and $generic[0].capabilities -contains "$moduleId.scenario-studio-v1"
    $adaptersEnabled=$protocol.capabilities -contains 'tables.scenario-adapters-v1'
    if ($adaptersEnabled) {
      $studioEnabled = $studioEnabled -and $generic[0].studio.launch -eq 'generic'
    }
    $tacticalEventsEnabled = $protocol.capabilities -contains 'tables.tactical-events-v1' -and $generic[0].tables.features.tacticalMap
    $resourcesEnabled = $studioEnabled -and $protocol.capabilities -contains 'tables.scenario-resources-v1'
    $setupEnabled = $resourcesEnabled -and $tacticalEventsEnabled -and $protocol.capabilities -contains 'tables.tactical-setup-v1'
    $counter = @{id='count'; name='Count'; scope='global'; type='int'; initialValue=0}
    $increment = @{id='increment'; kind='variable'; variable='count'; operation=@{type='add'; amount=1}}
    $notice = @{id='notice'; kind='presentation'; text='事件变量已提交'}
    $eventDefinition = @{
      id='client-check'; title='独立客户端校验'; audience=@{kind='table'}
      triggers=@(@{id='manual'; type='manual'}); steps=@($increment, $notice)
    }
    if($studioEnabled){
      $chapters=@(@{id=[Guid]::NewGuid().ToString();title='序章';text='落雨';hostNotes='保密'},@{id=[Guid]::NewGuid().ToString();title='清晨';blocks=@(@{id='intro';kind='公开描述';text='天亮了'},@{id='secret';kind='主持笔记';text='秘密'})})
      $manuscript = @{module=$moduleId; title='旧旅馆'; chapters=$chapters}
      if ($resourcesEnabled) {
        $plan = @{id='plan'; kind='地图'; name='旅馆平面图'; detail='楼梯通向大厅'}
        if ($setupEnabled) {
          $blank = @(0)*25
          $turn = @{id='turn'; kind='tactical_action'; action=@{op='face'; id='hero'; facing=2}}
          $cue = $eventDefinition.Clone()
          $cue.audience = @{kind='witnesses'; scene='hall'; x=1; y=1}
          $cue.secretNotes = '幕后提示'
          $cue.steps = @($turn, $increment, $notice)
          $plan.requires = @('tables.tactical-setup-v1')
          $plan.setup = @{
            scenes=@(@{id='hall'; name='大厅'; width=5; height=5; ground=$blank; objects=$blank; rugs=$blank; props=$blank; blocked=$blank})
            slots=@(@{id='hero'; name='住客'; scene='hall'; x=1; y=1})
            events=@($cue); variables=@($counter); utcOffsetMinutes=480
          }
        }
        $manuscript.library = @(
          $plan,
          @{id='keeper'; kind='人物'; name='旅店老板'; detail='幕后同谋'},
          @{id='key'; kind='线索'; name='钥匙'; detail='刻着房号'}
        )
        $chapters[0].resources = @('plan','keeper')
        $chapters[0].publicResources = @('plan')
        $chapters[1].resources = @('keeper','key')
        $chapters[1].publicResources = @('key')
      }
      if ($adaptersEnabled) {
        $before = ConvertTo-Json -Compress -InputObject (Invoke-AgencyRequest $gm GET '/scenario-studio')
        $checked = Invoke-AgencyRequest $gm POST '/scenario-studio/check' $manuscript
        Assert-Agency ($checked.Count -eq 2 -and $checked.module -eq $moduleId -and $checked.valid -is [bool] -and $checked.valid) 'Unexpected Studio check receipt'
        $after = ConvertTo-Json -Compress -InputObject (Invoke-AgencyRequest $gm GET '/scenario-studio')
        Assert-Agency ($before -ceq $after) 'Studio check changed the personal draft list'
        $checks.Add("scenario adapters ($moduleId): explicit read-only manuscript check and generic launch discovery")
      }
      $draft=Invoke-AgencyRequest $gm POST '/scenario-studio' $manuscript
      $edition=Invoke-AgencyRequest $gm POST "/scenario-studio/$($draft.id)/releases" @{revision=$draft.revision}
      $launchBody.scenarioReleaseId=$edition.id
    }
    $bridgeEnabled=$protocol.capabilities -contains 'tables.dice-bridge-v1' -and $generic[0].capabilities -contains "$moduleId.dice-bridge-v1"
    $botSetup=$bridgeEnabled -and $protocol.capabilities -contains 'tables.dice-bot-setup-v1'
    if($bridgeEnabled){
      $bridgeId=[Guid]::NewGuid().ToString('N')
      $bridgeToken=[Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
      $connection=@{format='agencyos.dice-connection/v1';mode='onebot';bridgeId=$bridgeId;bridgeToken=$bridgeToken;name='Independent bot'}
      $bot=Invoke-AgencyRequest $gm POST '/dice-bridge/bots' @{package=$connection;scope='personal'}
      if($botSetup){
        $bot=Invoke-AgencyRequest $gm PATCH "/dice-bridge/bots/$bridgeId" @{name='Independent bot';description='Cross-client verification'}
        Assert-Agency ($bot.description -eq 'Cross-client verification') 'Dice bot edit failed'
        $launchBody.diceBotId=$bridgeId
      }
    }
    $table=Invoke-AgencyRequest $gm POST '/tables' $launchBody
    Assert-Agency ($table.status -eq 'recruiting' -and $table.private -and $table.access.host) 'Generic table not created'
    $t='/tables/'+$table.id
    if ($tacticalEventsEnabled) {
      $variables = Invoke-AgencyRequest $gm PUT "$t/tactical-variables" @{
        revision = 0
        utcOffsetMinutes = 480
        variables = @($counter)
      }
      $eventConfig = Invoke-AgencyRequest $gm PUT "$t/tactical-events" @{
        revision = $variables.revision
        events = @($eventDefinition)
      }
      Assert-Agency (
        $variables.utcOffsetMinutes -eq 480 -and $variables.globalValues.count -eq 0
      ) 'Tactical variable setup failed'
    }
    if($bridgeEnabled){
      $select="/dice-bridge/tables/$($table.id)/bot"
      try {
        $selected=if($botSetup){Invoke-AgencyRequest $gm GET $select}else{Invoke-AgencyRequest $gm PUT $select @{botId=$bot.id}}
        Assert-Agency ($selected.bot.mode -eq 'onebot' -and $selected.bot.id -eq $bridgeId) 'Bridge selection failed'
        $null=Invoke-AgencyRequest $gm POST "$t/messages" @{text='/rh d100'}
        $headers=@{'X-Dice-Bridge-Token'=$bridgeToken;'X-Dice-Bridge-Channels'='1'}
        $endpoint="$env:AGENCY_API_BASE/dice-bridge/bridges/$bridgeId"
        $incoming=(Invoke-RestMethod "$endpoint/inbox" -Headers $headers).data.message
        Assert-Agency ($incoming.text -eq '/rh d100') 'Bridge did not receive public command'
        $reply=@{requestId=$incoming.requestId;outputs=@(@{visibility='private';text='Private test receipt'})}|ConvertTo-Json -Depth 5
        $ack=Invoke-RestMethod "$endpoint/result" -Method Post -Headers $headers -ContentType 'application/json' -Body $reply
        Assert-Agency ($ack.data.accepted) 'Bridge receipt was not accepted'
        if($protocol.capabilities -contains 'tables.dice-bridge-channels-v1'){
          Assert-Agency ($incoming.virtualGroup -match '^\d{5}0000$' -and $incoming.virtualUser -match '^0\d{15}$') 'Virtual group or user is invalid'
          $null=Invoke-AgencyRequest $gm POST "$t/messages" @{text='.r d6';botPrivate=$true}
          $dm=(Invoke-RestMethod "$endpoint/inbox" -Headers $headers).data.message
          Assert-Agency ($dm.direct -and $null -eq $dm.virtualGroup -and $dm.virtualUser -eq $incoming.virtualUser) 'Private event lost its virtual identity'
          $reply=@{requestId=$dm.requestId;outputs=@(@{visibility='table';text='Direct receipt'})}|ConvertTo-Json -Depth 5
          $null=Invoke-RestMethod "$endpoint/result" -Method Post -Headers $headers -ContentType 'application/json' -Body $reply
          $rows=(Invoke-AgencyRequest $gm GET "$t/messages").items
          Assert-Agency (@($rows|Where-Object {$_.botPrivate -and $_.text -eq 'Direct receipt'}).Count -eq 1) 'Direct reply was not private'
        }
        $checks.Add('Dice bridge: module opt-in, OneBot selection, polling and private receipt')
      } finally {
        $null=Invoke-AgencyRequest $gm PUT $select @{botId=$null}
        $null=Invoke-AgencyRequest $gm DELETE "/dice-bridge/bots/$bridgeId"
      }
    }
    $listed=@((Invoke-AgencyRequest $player GET "/tables?module=$moduleId")|Where-Object{$_.id -eq $table.id})
    Assert-Agency ($listed.Count -eq 1 -and !$listed[0].access.member) 'Generic table not listed'
    $refused=$false
    try{$null=Invoke-AgencyRequest $player POST "$t/join" @{password='wrong-password'}}catch{$refused=$_.Exception.Message.Contains('TABLE_PASSWORD')}
    Assert-Agency $refused 'Private table admitted a wrong password'
    # Sheets: drawn only from the template GET /modules serves (contract 1.11.0, sheets.v1).
    $kinds=@(); $sheet=$null
    if($generic[0].sheets){
      Assert-Agency ($protocol.capabilities -contains 'sheets.v1') 'Sheet capability missing'
      Assert-Agency ($generic[0].sheets.format -eq 1) "Unknown sheet format $($generic[0].sheets.format)"
      $kinds=@($generic[0].sheets.kinds|Where-Object{$_.seat -cne 'none'})
    }
    if($kinds.Count -gt 0){
      $sheet=Invoke-AgencyRequest $player POST '/sheets' @{module=$moduleId;kind=$kinds[0].id;name='跨语言角色';operationId=[Guid]::NewGuid().ToString()}
      Assert-Agency ($sheet.access.owner -and $sheet.version -eq 0 -and $sheet.kind -eq $kinds[0].id) 'Sheet not created'
      Assert-Agency (@((Invoke-AgencyRequest $player GET "/sheets?module=$moduleId")|Where-Object{$_.id -eq $sheet.id}).Count -eq 1) 'Own sheet not listed'
    }
    $joinBody=@{password='independent-pw'}
    if($sheet){$joinBody.sheetId=$sheet.id}
    $joined=Invoke-AgencyRequest $player POST "$t/join" $joinBody
    Assert-Agency ($joined.access.member -and $joined.players.id -contains $playerId) 'Generic join failed'
    if($sheet){Assert-Agency (@($joined.players|Where-Object{$_.id -eq $playerId})[0].sheetId -eq $sheet.id) 'Seated sheet missing from the table'}
    if ($setupEnabled) {
      # Bind only this fixture's participant, before start. The server resolves the frozen map.
      $beforeMap = Invoke-AgencyRequest $gm GET "$t/tactical"
      $cards = @($beforeMap.cards | Where-Object {$_.owner -eq $playerId})
      Assert-Agency ($cards.Count -eq 1) 'Expected a single tactical card for the seated player'
      $previousRevision = $eventConfig.revision
      $installed = Invoke-AgencyRequest $gm PUT "$t/tactical-setup" @{
        version=$beforeMap.version; revision=$previousRevision; resourceId='plan'
        bindings=@(@{slotId='hero'; cardId=$cards[0].id})
      }
      $eventConfig = Invoke-AgencyRequest $gm GET "$t/tactical-events"
      Assert-Agency (
        $installed.version -eq ($beforeMap.version + 1) -and $eventConfig.revision -eq ($previousRevision + 1) -and
        $installed.scenes[0].pawns[0].id -eq $cards[0].id -and $eventConfig.definitions[0].secretNotes -eq '幕后提示'
      ) 'The bound map and its event did not replace the previous configuration together'
    }
    $started=Invoke-AgencyRequest $gm POST "$t/start" @{}
    if($studioEnabled){
      $initial=Invoke-AgencyRequest $gm GET "$t/scenario"
      Assert-Agency ($initial.release.id -eq $edition.id -and $initial.version -eq 0 -and $initial.chapter.id -eq $chapters[0].id) 'Wrong initial scenario'
      if ($resourcesEnabled) {
        $opening = Invoke-AgencyRequest $player GET "$t/scenario"
        $publicMap = $opening.chapter.resources[0]
        Assert-Agency (
          $initial.release.library[1].detail -eq '幕后同谋' -and $opening.chapter.resources.Count -eq 1 -and
          $publicMap.id -eq 'plan' -and $publicMap.kind -eq '地图' -and $publicMap.name -eq '旅馆平面图' -and
          $publicMap.detail -eq '楼梯通向大厅' -and $publicMap.Keys.Count -eq 4 -and
          ($opening | ConvertTo-Json -Depth 30) -notmatch 'keeper|幕后|"(release|library|setup|requires|hostNotes)"'
        ) 'A public map lost its description or exposed private scenario data'
      }
      $null=Invoke-AgencyRequest $gm PATCH "$t/scenario" @{version=$initial.version;chapterId=$chapters[1].id}
      $shown=Invoke-AgencyRequest $player GET "$t/scenario"
      Assert-Agency ($shown.chapter.text -eq '天亮了' -and !$shown.ContainsKey('release') -and !$shown.chapter.ContainsKey('hostNotes') -and !$shown.chapter.ContainsKey('blocks')) 'Wrong player chapter projection'
      if ($resourcesEnabled) {
        Assert-Agency (
          $shown.chapter.resources.Count -eq 1 -and $shown.chapter.resources[0].id -eq 'key' -and
          $shown.chapter.resources[0].detail -eq '刻着房号' -and ($shown | ConvertTo-Json -Depth 30) -notmatch 'keeper|幕后|旅馆平面图'
        ) 'Chapter change did not isolate the new public clue'
        $checks.Add("scenario resources ($moduleId): frozen release, public map description, private NPC and chapter-scoped clue")
      }
      $checks.Add("scenario studio ($moduleId): publish, launch, advance and player read")
      if ($protocol.capabilities -contains 'tables.scenario-releases-v1') {
        # Table A is already on chapter two. Replace this same draft, not its frozen release.
        $path = "/scenario-studio/$($draft.id)"
        $newOpening = @{id=[Guid]::NewGuid().ToString(); title='再访'; text='雪停了'; hostNotes='新版秘密'}
        $edit = @{revision=$draft.revision; title='重返旅馆'; chapters=@($newOpening)}
        if ($resourcesEnabled) { $edit.library = $manuscript.library }
        $saved = Invoke-AgencyRequest $gm PUT $path $edit
        $second = Invoke-AgencyRequest $gm POST "$path/releases" @{revision=$saved.revision}
        $history = "/scenario-studio/releases?module=$moduleId&draftId=$($draft.id)&limit=1"
        $latest = Invoke-AgencyRequest $gm GET $history
        Assert-Agency ($latest.items.Count -eq 1 -and $latest.nextBefore) 'Missing release history cursor'
        $older = Invoke-AgencyRequest $gm GET "$history&before=$($latest.nextBefore)"
        $b = $latest.items[0]
        $c = $older.items[0]
        Assert-Agency (
          $older.items.Count -eq 1 -and !$older.ContainsKey('nextBefore') -and
          $b.id -eq $second.id -and $b.revision -eq 2 -and $b.title -eq '重返旅馆' -and $b.firstChapterTitle -eq '再访' -and
          $c.id -eq $edition.id -and $c.revision -eq 1 -and $c.title -eq '旧旅馆' -and $c.firstChapterTitle -eq '序章'
        ) 'History did not preserve both releases and their original titles'
        $fields = 'id','draftId','module','revision','title','firstChapterTitle','publishedAt'
        foreach ($entry in $b,$c) {
          Assert-Agency (
            $entry.draftId -eq $draft.id -and $entry.module -eq $moduleId -and
            @($entry.Keys | Where-Object {$_ -cnotin $fields}).Count -eq 0
          ) 'Invalid or overexposed scenario release summary'
        }
        $foreign = Invoke-AgencyRequest $player GET $history
        Assert-Agency ($foreign.items.Count -eq 0 -and !$foreign.ContainsKey('nextBefore')) 'Player saw host release history'

        # A retry keeps the same operation and release. Choosing the older edition needs a new operation.
        $launch = @{module=$moduleId; title='跨语言乙桌'; scenarioReleaseId=$b.id; operationId=[Guid]::NewGuid().ToString()}
        $tableB = Invoke-AgencyRequest $gm POST '/tables' $launch
        $retry = Invoke-AgencyRequest $gm POST '/tables' $launch
        Assert-Agency ($retry.id -eq $tableB.id) 'Retry created another table'
        $launch.scenarioReleaseId = $c.id
        $conflict = $false
        try { $null = Invoke-AgencyRequest $gm POST '/tables' $launch } catch {
          $conflict = $_.Exception.Message.Contains('TABLE_OPERATION_CONFLICT')
        }
        Assert-Agency $conflict 'One table operation accepted two different releases'
        $launch.operationId = [Guid]::NewGuid().ToString()
        $launch.title = '跨语言丙桌'
        $tableC = Invoke-AgencyRequest $gm POST '/tables' $launch
        $stateB = Invoke-AgencyRequest $gm GET "/tables/$($tableB.id)/scenario"
        $stateC = Invoke-AgencyRequest $gm GET "/tables/$($tableC.id)/scenario"
        $stateA = Invoke-AgencyRequest $gm GET "$t/scenario"
        Assert-Agency (
          $stateB.release.id -eq $b.id -and $stateB.release.revision -eq 2 -and $stateB.version -eq 0 -and
          $stateB.chapter.id -eq $newOpening.id -and $stateB.chapter.text -eq '雪停了'
        ) 'Table B did not start at the revised opening'
        Assert-Agency (
          $stateC.release.id -eq $c.id -and $stateC.release.revision -eq 1 -and $stateC.version -eq 0 -and
          $stateC.chapter.id -eq $chapters[0].id -and $stateC.chapter.text -eq '落雨'
        ) 'Table C did not restart at the original opening'
        Assert-Agency (
          $stateA.release.id -eq $edition.id -and $stateA.release.revision -eq 1 -and $stateA.version -eq 1 -and
          $stateA.chapter.id -eq $chapters[1].id -and $stateA.chapter.text -eq '天亮了'
        ) 'Revising or replaying the scenario changed table A'
        $null = Invoke-AgencyRequest $gm POST "/tables/$($tableB.id)/end" @{}
        $null = Invoke-AgencyRequest $gm POST "/tables/$($tableC.id)/end" @{}
        $checks.Add("scenario releases ($moduleId): private history, retry, A stays advanced, B starts r2 and C restarts r1")
      }
    }
    Assert-Agency ($started.status -eq 'active') 'Generic table not started'
    if ($tacticalEventsEnabled) {
      $triggered = Invoke-AgencyRequest $gm POST "$t/tactical-events/client-check/trigger" @{
        revision = $eventConfig.revision
        triggerId = 'manual'
      }
      $hostVariables = Invoke-AgencyRequest $gm GET "$t/tactical-variables"
      $playerEvents = Invoke-AgencyRequest $player GET "$t/tactical-events"
      $run = @($triggered.runs | Where-Object {$_.eventId -eq 'client-check'})
      Assert-Agency ($hostVariables.globalValues.count -eq 1 -and $run.Count -eq 1) 'Tactical event did not update its variable'
      $playerEventJson = ConvertTo-Json -InputObject $playerEvents -Depth 20 -Compress
      Assert-Agency ($playerEventJson.Contains('事件变量已提交')) 'Player event projection omitted its public presentation'
      if ($setupEnabled) {
        $live = Invoke-AgencyRequest $player GET "$t/tactical"
        $hero = $live.scenes[0].pawns[0]
        Assert-Agency (
          $hero.id -eq $cards[0].id -and $hero.facing -eq 2 -and $hero.controls -and
          $playerEventJson -notmatch '幕后提示|"(definitions|variables|action|secretNotes|plan)"'
        ) 'Slot action or witness-only event projection failed'
        $checks.Add("tactical setup ($moduleId): bind a release slot, turn the player pawn and read only the visible dialogue")
      }
      $denied = $false
      try {
        $null = Invoke-AgencyRequest $player GET "$t/tactical-variables"
      } catch {
        $denied = $_.Exception.Message -match 'TACTICAL_FORBIDDEN'
      }
      Assert-Agency $denied 'A player read the host-only variable table'
      $checks.Add("tactical events ($moduleId): independent client configures variables and events, commits a variable step, reads public text, and cannot read host variables")
    }
    $said=Invoke-AgencyRequest $player POST "$t/messages" @{text='通用桌上的独立客户端消息';operationId=[Guid]::NewGuid().ToString()}
    $open=Invoke-AgencyRequest $player POST '/dice/rolls' @{expression='2d6+1';tableId=$table.id;visibility='table';purpose='通用桌自由掷骰'}
    Assert-Agency ($open.total -ge 3 -and $open.total -le 13 -and $open.terms[0].faces.Count -eq 2) 'Generic free roll shape failed'
    $hidden=Invoke-AgencyRequest $player POST '/dice/rolls' @{expression='1d20';tableId=$table.id;visibility='hosts'}
    if($sheet){
      # Every step below is optional in a declaration: each runs when the template allows it, and
      # is required only when AGENCY_GENERIC_MODULE names the module (the verification's sample).
      $require=[bool]$env:AGENCY_GENERIC_MODULE
      $steps=[System.Collections.Generic.List[string]]::new()
      $sheet=Invoke-AgencyRequest $player GET "/sheets/$($sheet.id)"
      # Edit the first field the player may change whose type this client changes generically.
      # Ids and types are compared case-sensitively (maxHp and maxHP are two fields).
      $fields=@($kinds[0].groups|ForEach-Object{$_.fields})
      $field=@($fields|Where-Object{$sheet.editable -ccontains $_.id -and $_.type -cin @('integer','number','boolean','text')})[0]
      if($field){
        $old=$sheet.values[$field.id]
        $value=switch($field.type){
          'boolean'{-not $old}
          'text'{'PS'.Substring(0,[Math]::Min(2,[int]$field.maxLength))}
          default{
            # One step inside the field's bounds and the server's safe integer range (2^53-1).
            $safe=9007199254740991
            $high=if($null -ne $field.max){[Math]::Min([double]$field.max,$safe)}else{$safe}
            $low=if($null -ne $field.min){[Math]::Max([double]$field.min,-$safe)}else{-$safe}
            if($old+1 -le $high){$old+1}elseif($old-1 -ge $low){$old-1}else{$old}
          }
        }
        $edited=Invoke-AgencyRequest $player PATCH "/sheets/$($sheet.id)" @{version=$sheet.version;values=@{($field.id)=$value}}
        Assert-Agency ($edited.values[$field.id] -eq $value -and $edited.version -eq $sheet.version+1) 'Sheet edit failed'
        $stale=$false
        try{$null=Invoke-AgencyRequest $player PATCH "/sheets/$($sheet.id)" @{version=$sheet.version;values=@{($field.id)=$old}}}catch{$stale=$_.Exception.Message.Contains('SHEET_VERSION')}
        Assert-Agency $stale 'A stale sheet version was accepted'
        $sheet=$edited
        $steps.Add("edit $($field.id) with version, stale version refused")
      }elseif($require){throw 'No field the player may edit generically'}
      $seated=Invoke-AgencyRequest $gm GET "$t/sheets"
      Assert-Agency ($seated.id -contains $sheet.id) 'Host cannot read the seated sheet'
      # Run the first action the sheet offers at this table that needs no row; parameters default.
      $here=@($sheet.tables|Where-Object{$_.id -eq $table.id})[0]
      Assert-Agency ($null -ne $here) 'The sheet does not list the table it is at'
      $action=@($kinds[0].actions|Where-Object{$here.actions -ccontains $_.id -and !$_.list})[0]
      if($action){
        $ran=Invoke-AgencyRequest $player POST "/sheets/$($sheet.id)/actions/$($action.id)" @{tableId=$table.id}
        Assert-Agency ($null -ne $ran.rolls -and $null -ne $ran.messages) 'Action result shape failed'
        if($require){Assert-Agency (($ran.rolls.Count+$ran.messages.Count) -gt 0) 'The action recorded nothing'}
        $steps.Add("action $($action.id)")
      }elseif($require){throw 'No action to run at the table'}
      $checks.Add("sheets ($moduleId): template format 1, create, join with the sheet, host reads the table's sheets; "+$(if($steps.Count){$steps -join '; '}else{'no field it edits generically, no action'}))
    }
    # NPC seats (contract 1.15.0, sheets.npc-seats-v1): the host seats a sheet of their own of a kind
    # the template marks hostSeat. The table lists it in npcs, and its sheets list it with seat npc.
    $npc=$null
    $npcKinds=@()
    if($generic[0].sheets -and $protocol.capabilities -contains 'sheets.npc-seats-v1'){$npcKinds=@($generic[0].sheets.kinds|Where-Object{$_.hostSeat})}
    if($npcKinds.Count -gt 0){
      $npc=Invoke-AgencyRequest $gm POST '/sheets' @{module=$moduleId;kind=$npcKinds[0].id;name='跨语言NPC';operationId=[Guid]::NewGuid().ToString()}
      $notHost=$false
      try{$null=Invoke-AgencyRequest $player POST "$t/sheets" @{sheetId=$npc.id}}catch{$notHost=$_.Exception.Message.Contains('TABLE_HOST_REQUIRED')}
      Assert-Agency $notHost 'A player seated an NPC'
      $withNpc=Invoke-AgencyRequest $gm POST "$t/sheets" @{sheetId=$npc.id}
      Assert-Agency (@($withNpc.npcs|Where-Object{$_.sheetId -eq $npc.id -and $_.owner.id -eq $npc.owner.id}).Count -eq 1) 'NPC missing from the table'
      $again=Invoke-AgencyRequest $gm POST "$t/sheets" @{sheetId=$npc.id}
      Assert-Agency (@($again.npcs).Count -eq @($withNpc.npcs).Count) 'Seating an NPC twice changed the table'
      $atTable=Invoke-AgencyRequest $gm GET "$t/sheets"
      $npcView=@($atTable|Where-Object{$_.id -eq $npc.id})[0]
      Assert-Agency ($npcView -and @($npcView.tables|Where-Object{$_.id -eq $table.id -and $_.seat -ceq 'npc'}).Count -eq 1) 'The table does not list the NPC as one'
      if($sheet){Assert-Agency (@(@($atTable|Where-Object{$_.id -eq $sheet.id})[0].tables|Where-Object{$_.id -eq $table.id -and $_.seat -ceq 'player'}).Count -eq 1) "The player's sheet is not seated as a player's"}
      Assert-Agency (@((Invoke-AgencyRequest $player GET "$t/sheets")|Where-Object{$_.id -eq $npc.id}).Count -eq 1) 'A player at the table cannot read the NPC'
      $checks.Add("npc seats ($moduleId): player refused, host seats an own hostSeat sheet (twice: no change), listed in npcs and as seat npc, players read it")
    }elseif($env:AGENCY_GENERIC_MODULE -and $protocol.capabilities -contains 'sheets.npc-seats-v1' -and $generic[0].sheets){throw 'No kind hosts may seat'}
    if($generic[0].capabilities -ccontains 'dice-chat.custom-troupe-v1'){
      # 1. Template library CRUD (POST, GET, PATCH, DELETE /dice-chat/templates)
      $libWidgets=@(
        @{id='w_str';key='str';kind='number';label='力量';span=4;see='all';edit='owner';defaultValue=60}
        @{id='w_secret';key='gm_note';kind='number';label='暗记';span=4;see='hosts';edit='host';defaultValue=77}
        @{id='w_roll';key='atk';kind='dice';label='攻击检定';span=4;see='all';edit='owner';expression='ra {str}'}
      )
      $savedTpl=Invoke-AgencyRequest $gm POST '/dice-chat/templates' @{name='PS契约样板';description='独立客户端验证';sheetStyle='paper';widgets=$libWidgets}
      Assert-Agency ($null -ne $savedTpl.id -and $savedTpl.name -eq 'PS契约样板') 'Create dice-chat template failed'
      $allTpls=Invoke-AgencyRequest $gm GET '/dice-chat/templates'
      Assert-Agency ($allTpls.id -contains $savedTpl.id) 'List dice-chat templates missing created template'
      $patchedTpl=Invoke-AgencyRequest $gm PATCH "/dice-chat/templates/$($savedTpl.id)" @{name='PS契约样板v2';sheetStyle='cards'}
      Assert-Agency ($patchedTpl.name -eq 'PS契约样板v2' -and $patchedTpl.sheetStyle -eq 'cards') 'Patch dice-chat template failed'
      $delTpl=Invoke-AgencyRequest $gm DELETE "/dice-chat/templates/$($savedTpl.id)"
      Assert-Agency ($delTpl.deleted -eq $true -and $delTpl.id -eq $savedTpl.id) 'Delete dice-chat template failed'

      # 2. Per-table template (GET null -> PUT -> GET visibility check)
      $emptyTableTpl=Invoke-AgencyRequest $gm GET "/dice-chat/tables/$($table.id)/template"
      Assert-Agency ($null -eq $emptyTableTpl) 'Fresh table template must be null'
      $pubTableTpl=Invoke-AgencyRequest $gm PUT "/dice-chat/tables/$($table.id)/template" @{name='桌内契约样板';description='桌内测试';sheetStyle='paper';widgets=$libWidgets}
      Assert-Agency ($pubTableTpl.tableId -eq $table.id -and $pubTableTpl.widgets.Count -eq 3) 'Put table template failed'
      $playerTableTpl=Invoke-AgencyRequest $player GET "/dice-chat/tables/$($table.id)/template"
      Assert-Agency (@($playerTableTpl.widgets|Where-Object{$_.see -eq 'hosts'}).Count -eq 0) 'Player table template leaked host-only widget'

      # 3. Per-table settings (GET, PUT /dice-chat/tables/{tableId}/settings)
      $initSettings=Invoke-AgencyRequest $gm GET "/dice-chat/tables/$($table.id)/settings"
      Assert-Agency ($initSettings.defaultDie -eq 100 -and $initSettings.version -eq 0) 'Initial table settings mismatch'
      $updSettings=Invoke-AgencyRequest $gm PUT "/dice-chat/tables/$($table.id)/settings" @{defaultDie=100}
      Assert-Agency ($updSettings.defaultDie -eq 100 -and $updSettings.version -eq 1) 'Update table settings failed'

      # 4. Custom sheets (PUT, GET, quick-dice POST /roll)
      $mySheet=Invoke-AgencyRequest $player PUT "/dice-chat/tables/$($table.id)/custom-sheets/$playerId" @{characterName='PS冒险者';values=@{str=65}}
      Assert-Agency ($mySheet.ownerId -eq $playerId -and $mySheet.values.str -eq 65) 'Put custom sheet failed'
      $tableCustomSheets=Invoke-AgencyRequest $gm GET "/dice-chat/tables/$($table.id)/custom-sheets"
      Assert-Agency ($tableCustomSheets.ownerId -contains $playerId) 'List custom sheets missing player sheet'
      $quickRoll=Invoke-AgencyRequest $player POST "/dice-chat/tables/$($table.id)/custom-sheets/$playerId/roll" @{widgetId='w_roll'}
      Assert-Agency ($quickRoll.total -ge 1 -and $quickRoll.total -le 100) 'Custom sheet quick roll failed'

      # 5. Slash commands (POST /dice-chat/tables/{tableId}/command)
      $cmdRb=Invoke-AgencyRequest $gm POST "/dice-chat/tables/$($table.id)/command" @{command='/rb 60'}
      Assert-Agency ($cmdRb.rolls.Count -eq 1 -and $cmdRb.rolls[0].adjustments.Count -eq 1) 'Command /rb failed'
      $cmdSt=Invoke-AgencyRequest $player POST "/dice-chat/tables/$($table.id)/command" @{command='/st str+5'}
      Assert-Agency ($cmdSt.sheetUpdated -eq $true) 'Command /st failed'
      $cmdSet=Invoke-AgencyRequest $gm POST "/dice-chat/tables/$($table.id)/command" @{command='/set 20'}
      Assert-Agency ($cmdSet.defaultDie -eq 20 -and $cmdSet.defaultDieChanged -eq $true -and $cmdSet.defaultDieVersion -eq 2) 'Command /set failed'

      # 6. Peer template CRUD (player creates & deletes own template), portrait limit (<=1), bookshelf & overview
      $playerTpl=Invoke-AgencyRequest $player POST '/dice-chat/templates' @{name='玩家自建样板';description='平级权限验证';sheetStyle='paper';widgets=@(@{id='w_p1';key='avatar';kind='portrait';label='立绘';span=4;see='all';edit='owner'})}
      Assert-Agency ($null -ne $playerTpl.id -and $playerTpl.name -eq '玩家自建样板') 'Peer player template creation failed'
      $dupPortraitFailed=$false
      try{$null=Invoke-AgencyRequest $player POST '/dice-chat/templates' @{name='双立绘拦截';widgets=@(@{id='p1';key='a1';kind='portrait';label='立绘1';span=4},@{id='p2';key='a2';kind='portrait';label='立绘2';span=4})}}catch{$dupPortraitFailed=$_.Exception.Message.Contains('INVALID_TEMPLATE')}
      Assert-Agency $dupPortraitFailed 'Template with 2 portrait widgets should be rejected'
      $null=Invoke-AgencyRequest $player DELETE "/dice-chat/templates/$($playerTpl.id)"
      $mySheets=Invoke-AgencyRequest $player GET '/dice-chat/my-sheets'
      Assert-Agency ($mySheets.tableId -contains $table.id) 'Bookshelf /dice-chat/my-sheets missing player sheet'
      $overview=Invoke-AgencyRequest $player GET '/dice-chat/overview'
      Assert-Agency ($overview.ownedSheets.total -ge 1 -and $overview.joinedTables.total -ge 1) 'Overview /dice-chat/overview counts mismatch'
      $checks.Add("custom troupe ($moduleId): 14 contract-validated routes (overview, bookshelf, peer templates CRUD, portrait limit, table template visibility, settings version, custom sheets, quick roll, /rb /st /set)")
    }
    $chat=Invoke-AgencyRequest $gm GET "$t/messages"
    Assert-Agency ($said.id -in $chat.items.id -and $open.id -in $chat.items.roll.id -and $hidden.id -in $chat.items.roll.id) 'Generic chat missing message or rolls'
    $log=Invoke-AgencyRequest $gm GET "$t/rolls"
    Assert-Agency ($open.id -in $log.items.id -and $hidden.id -in $log.items.id) 'Generic roll log incomplete'
    $read=Invoke-AgencyRequest $gm GET "/dice/rolls/$($hidden.id)"
    Assert-Agency ($read.visibility -eq 'hosts' -and $read.total -eq $hidden.total) 'Hosts roll not readable by the host'
    $ended=Invoke-AgencyRequest $gm POST "$t/end" @{}
    Assert-Agency ($ended.status -eq 'ended') 'Generic table not ended'
    $closed=$false
    try{$null=Invoke-AgencyRequest $player POST "$t/messages" @{text='结束后'}}catch{$closed=$_.Exception.Message.Contains('TABLE_ENDED')}
    Assert-Agency $closed 'Ended generic table still takes messages'
    # Sheets kept at the end (contract 1.15.0, sheets.snapshots-v1): the host reads a read-only copy
    # of every sheet seated there; a later change does not reach it; a player gets none.
    if($protocol.capabilities -contains 'sheets.snapshots-v1' -and ($sheet -or $npc)){
      $kept=Invoke-AgencyRequest $gm GET "$t/sheets"
      foreach($one in @($sheet,$npc)|Where-Object{$_}){
        $copy=@($kept|Where-Object{$_.id -eq $one.id})[0]
        Assert-Agency ($copy -and $copy.snapshot.tableId -eq $table.id -and $copy.snapshot.takenAt -and @($copy.editable).Count -eq 0 -and @($copy.tables).Count -eq 0) "The ended table did not keep sheet $($one.id)"
      }
      if($npc){
        $live=Invoke-AgencyRequest $gm GET "/sheets/$($npc.id)"
        Assert-Agency ($null -eq $live.snapshot) 'A live sheet reads as a kept one'
        $renamed=Invoke-AgencyRequest $gm PATCH "/sheets/$($npc.id)" @{version=$live.version;name='结束后改名'}
        Assert-Agency ($renamed.name -eq '结束后改名') 'NPC rename failed'
        $still=@((Invoke-AgencyRequest $gm GET "$t/sheets")|Where-Object{$_.id -eq $npc.id})[0]
        Assert-Agency ($still.name -eq '跨语言NPC' -and $still.version -eq @($kept|Where-Object{$_.id -eq $npc.id})[0].version) 'A change after the end reached the kept copy'
      }
      $playerKept=Invoke-AgencyRequest $player GET "$t/sheets"
      Assert-Agency (@($playerKept).Count -eq 0) 'A player read the kept copies'
      $checks.Add("kept sheets ($moduleId): the ended table's host reads read-only copies (snapshot set, nothing editable), a later change does not reach them, a player gets none")
    }
    $checks.Add("generic tables ($moduleId): module list, private table, join with password, start, chat, free rolls (table, hosts) in chat and roll log, end")
    # Scene and faction channels (contract 1.24.0): a second table whose player walks from one scene to another.
    if($protocol.capabilities -contains 'tables.scene-chat-v1' -and $generic[0].tables.features.sceneChat -and @($generic[0].sheets.kinds|Where-Object{$_.seat -eq 'required'}).Count -eq 0){
      $split=Invoke-AgencyRequest $gm POST '/tables' @{module=$moduleId;title='跨语言分队桌'}
      $s=$split.id
      $null=Invoke-AgencyRequest $player POST "/tables/$s/join" @{}
      # Two players make two factions possible. The second one's account is only for this table.
      $session=Invoke-AgencyRequest $other POST '/auth/register' @{email="$([Guid]::NewGuid())@example.invalid";password="Aa1-$([Guid]::NewGuid())";displayName='跨语言验证队友'}
      $other.Token=$session.token
      $null=Invoke-AgencyRequest $other POST "/tables/$s/join" @{}
      function Invoke-Map($Action){
        $now=Invoke-AgencyRequest $gm GET "/tables/$s/tactical"
        return Invoke-AgencyRequest $gm POST "/tables/$s/tactical" @{version=$now.version;action=$Action}
      }
      $settings=(Invoke-AgencyRequest $gm GET "/tables/$s/tactical").settings
      $settings.enabled=$true;$settings.sceneChat=$true
      $null=Invoke-Map @{op='settings';settings=$settings}
      $blank=@(0)*25
      $scenes=@('hall','cellar')|ForEach-Object{@{id=$_;name="场景-$_";width=5;height=5;ground=$blank;objects=$blank;rugs=$blank;props=$blank;blocked=$blank}}
      # A pawn in the built-in character art (contract 1.25.0). The map carries only a recipe; its parts
      # are files of the pack that every signed-in client can download.
      $look=$null
      if($protocol.capabilities -contains 'tables.pack-pawns-v1'){
        $look='pack1:agencyos-64px:标准:body1.top3.hair4.hat1:.2c5aa8.b04a5a...'
        $null,$pack,$body,$parts,$null=$look -split ':'
        $art=Invoke-AgencyRequest $player GET "/character-packs/$pack" -AsBytes
        $archive=[IO.Compression.ZipArchive]::new([IO.MemoryStream]::new([byte[]]$art))
        try{
          foreach($part in $parts -split '\.'){
            Assert-Agency ($part -cmatch '^([a-zA-Z]+)([1-9]\d*)$') 'Recipe part malformed'
            $layer='parts/{0}/{1}_p{2:d2}.png' -f $body,$Matches[1],[int]$Matches[2]
            Assert-Agency ($null -ne $archive.GetEntry($layer)) "The built-in pack lacks $layer"
          }
        }finally{$archive.Dispose()}
        $clerk=@{x=2;y=2;name='接待员';portrait=0;hidden=$false;sprite=$look}
        $scenes[0].pawns=@($clerk)
      }
      $map=Invoke-Map @{op='publish';scenes=@($scenes)}
      $card=@($map.cards|Where-Object{$_.owner -eq $playerId})[0].id
      $otherCard=@($map.cards|Where-Object{$_.owner -eq $session.user.id})[0].id
      $null=Invoke-Map @{op='deploy';id=$card;scene='hall';x=1;y=1}
      $null=Invoke-Map @{op='deploy';id=$otherCard;scene='hall';x=2;y=1}
      if($look){
        $refused=$false
        $clerk.sprite='pack1:my-pack:标准:body1'
        try{$null=Invoke-Map @{op='publish';scenes=@($scenes)}}catch{$refused=$_.Exception.Message.Contains('TACTICAL_RULE')}
        Assert-Agency $refused 'A map took art that others may not have'
      }
      $null=Invoke-AgencyRequest $gm POST "/tables/$s/start" @{}
      if($look){
        foreach($viewer in $gm,$player){
          $shown=@((Invoke-AgencyRequest $viewer GET "/tables/$s/tactical").scenes|Where-Object{$_.id -eq 'hall'}|ForEach-Object{$_.pawns}|Where-Object{$_.name -eq '接待员'})
          Assert-Agency ($shown.Count -eq 1 -and $shown[0].sprite -ceq $look) 'A published pawn lost its look'
        }
        $checks.Add("map pawns ($moduleId): a recipe for the built-in art reaches host and player as published, its parts are in the pack; another pack is refused")
      }
      $mine=Get-AgencyChannel $player $s
      Assert-Agency ($mine.sceneChat -and @($mine.scenes).Count -eq 1 -and $mine.scenes[0].id -eq 'hall') 'Player channels are not their scene'
      Assert-Agency (@((Get-AgencyChannel $gm $s).scenes).Count -eq 2) 'Host channels are not every scene'
      $hall=Send-AgencyTableMessage $player $s '只在大厅说' 'hall'
      $cellar=Send-AgencyTableMessage $gm $s '只在地窖说' 'cellar'
      $whole=Send-AgencyTableMessage $gm $s '全桌都听得到'
      $sceneRoll=Invoke-AgencyRequest $gm POST '/dice/rolls' @{tableId=$s;expression='1d20';visibility='table';scene='cellar'}
      Assert-Agency ($hall.scene.id -eq 'hall' -and $null -eq $whole.scene -and $sceneRoll.scene.id -eq 'cellar') 'Messages do not name their scene'
      $seen=(Get-AgencyTableHistory $player $s).items.id
      Assert-Agency ($hall.id -in $seen -and $whole.id -in $seen -and $cellar.id -notin $seen -and $sceneRoll.id -notin $seen) 'A player read another scene'
      Assert-Agency ($sceneRoll.id -notin (Get-AgencyTableHistory $player $s -Kind rolls).items.id) 'A player read a roll of another scene'
      $only=(Get-AgencyTableHistory $gm $s -Scene 'cellar').items.id
      Assert-Agency ($cellar.id -in $only -and $hall.id -notin $only -and $whole.id -notin $only) 'Scene filter mismatch'
      $tableOnly=(Get-AgencyTableHistory $gm $s -TableOnly).items.id
      Assert-Agency ($whole.id -in $tableOnly -and $hall.id -notin $tableOnly) 'Table filter mismatch'
      $outside=$false
      try{$null=Send-AgencyTableMessage $player $s '隔墙喊话' 'cellar'}catch{$outside=$_.Exception.Message.Contains('SCENE_CHAT_FORBIDDEN')}
      Assert-Agency $outside 'A player spoke in a scene they are not in'
      $null=Invoke-Map @{op='deploy';id=$card;scene='cellar';x=1;y=1}
      $moved=(Get-AgencyTableHistory $player $s).items.id
      Assert-Agency ($hall.id -notin $moved -and $cellar.id -notin $moved -and $whole.id -in $moved) 'History did not follow the player to the new scene'
      # A faction has a channel only while another faction has players too.
      $team=(Get-AgencyChannel $player $s)
      Assert-Agency (!$team.factionChat) 'A faction channel without another faction'
      $closed=$false
      try{$null=Send-AgencyTableMessage $player $s '还没有别的阵营' -Faction $team.factions[0].name}catch{$closed=$_.Exception.Message.Contains('FACTION_CHAT_OFF')}
      Assert-Agency $closed 'A faction channel without another faction took a message'
      $null=Invoke-Map @{op='manage';id=$otherCard;faction='另一队'}
      $team=(Get-AgencyChannel $player $s)
      Assert-Agency ($team.factionChat -and @($team.factions).Count -eq 1 -and @((Get-AgencyChannel $gm $s).factions).Count -eq 2) 'Faction channels mismatch'
      $own=$team.factions[0].name
      $plan=Send-AgencyTableMessage $player $s '只给本阵营' -Faction $own
      Assert-Agency ($plan.faction -eq $own -and $null -eq $plan.scene) 'Message does not name its faction'
      Assert-Agency ($plan.id -notin (Get-AgencyTableHistory $other $s).items.id) 'A player read another faction'
      $factionOnly=(Get-AgencyTableHistory $gm $s -Faction $own).items.id
      Assert-Agency ($plan.id -in $factionOnly -and $whole.id -notin $factionOnly) 'Faction filter mismatch'
      $outside=$false
      try{$null=Send-AgencyTableMessage $other $s '混进来' -Faction $own}catch{$outside=$_.Exception.Message.Contains('FACTION_CHAT_FORBIDDEN')}
      Assert-Agency $outside 'A player spoke to a faction they are not in'
      $null=Invoke-AgencyRequest $gm POST "/tables/$s/end" @{}
      $checks.Add("scene channels ($moduleId): own scene only in history, rolls and after a move; host reads and filters every scene; speaking elsewhere is refused")
      $checks.Add("faction channels ($moduleId): closed while no other faction has players; then own faction only, across scenes; speaking to another is refused")
    }
  }else{Write-Output 'SKIP generic tables: no running module uses the platform table flow'}
  $checks|ForEach-Object{Write-Output "PASS $_"}
  Write-Output ('RESULT '+(@{passed=$checks.Count;language='PowerShell 7';businessTransport='HTTP JSON; no official frontend imports'}|ConvertTo-Json -Compress))
}finally{Disconnect-Agency $player;Disconnect-Agency $other;Disconnect-Agency $gm}

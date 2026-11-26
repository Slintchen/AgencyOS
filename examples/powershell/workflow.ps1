# Creates disposable domain objects; run against an isolated test server, never a live campaign.
param([string]$BaseUrl=$env:AGENCY_API_BASE)
$ErrorActionPreference='Stop'
. "$PSScriptRoot/AgencyClient.ps1"
function Assert-Agency($Condition,[string]$Message){if(!$Condition){throw $Message}}
$gm=New-AgencyClient $BaseUrl
$player=New-AgencyClient $BaseUrl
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
  $card=Invoke-AgencyRequest $player GET '/characters/me'
  $catalog=Invoke-AgencyRequest $player GET '/catalog'
  $card=Invoke-AgencyRequest $player PATCH '/characters/me' @{version=$card.version;name='独立客户端特工';anomaly=$catalog.anomalies[0].id}
  Assert-Agency ($card.abilities.Count -eq 3) 'TA abilities not populated'
  $mission=Invoke-AgencyRequest $gm POST '/missions' @{code='PS-'+[Guid]::NewGuid().ToString('N').Substring(0,14);name='跨语言流程验证';type='retrieval';scheduledAt=[DateTimeOffset]::UtcNow.ToString('o');summary='测试环境中的独立客户端协议验证';capacity=1}
  $m='/missions/'+$mission.id
  $null=Invoke-AgencyRequest $player POST "$m/join" @{}
  $mission=Invoke-AgencyRequest $gm POST "$m/start" @{}
  $checks.Add('triangle: character creation/update, recruitment, join, start')
  $r='/rooms/'+$mission.roomId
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
  $checks|ForEach-Object{Write-Output "PASS $_"}
  Write-Output ('RESULT '+(@{passed=$checks.Count;language='PowerShell 7';businessTransport='HTTP JSON; no official frontend imports'}|ConvertTo-Json -Compress))
}finally{Disconnect-Agency $player;Disconnect-Agency $gm}

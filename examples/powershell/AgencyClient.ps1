# Independent PowerShell 7 / .NET HTTP client. No Node.js, Electron, React or database access.
function New-AgencyClient {
  param([Parameter(Mandatory)][string]$BaseUrl)
  $uri=[Uri]$BaseUrl
  if($uri.Scheme -notin @('http','https') -or $uri.UserInfo -or $uri.Query -or $uri.Fragment){throw 'Use an HTTP(S) API base URL without credentials, query or fragment.'}
  @{Base=$BaseUrl.TrimEnd('/');Token='';Http=[System.Net.Http.HttpClient]::new()}
}
function Invoke-AgencyRequest {
  param([Parameter(Mandatory)]$Client,[Parameter(Mandatory)][string]$Method,[Parameter(Mandatory)][string]$Path,$Body,[switch]$AsText,[switch]$AsBytes)
  if(!$Path.StartsWith('/') -or $Path.StartsWith('//') -or $Path.Contains('://')){throw 'Use an API-relative path.'}
  $request=[System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::new($Method),$Client.Base+$Path)
  try {
    if($Client.Token){$request.Headers.Authorization=[System.Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer',$Client.Token)}
    if($PSBoundParameters.ContainsKey('Body')){$request.Content=[System.Net.Http.StringContent]::new(($Body|ConvertTo-Json -Depth 100 -Compress),[Text.Encoding]::UTF8,'application/json')}
    $response=$Client.Http.SendAsync($request).GetAwaiter().GetResult()
    try{
      if(!$response.IsSuccessStatusCode){
        $message=$response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
        try{$errorData=$message|ConvertFrom-Json -AsHashtable;throw [Exception]::new("HTTP $([int]$response.StatusCode): $($errorData.error.code): $($errorData.error.message)")}catch{throw "HTTP $([int]$response.StatusCode) $Method $Path failed. $($_.Exception.Message)"}
      }
      if([int]$response.StatusCode -eq 204){return $null}
      if($AsBytes){return ,$response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()}
      $text=$response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
      if($AsText){return $text}
      $result=ConvertFrom-Json -InputObject $text -AsHashtable
      if($result.ContainsKey('data')){return ,$result.data}
      return ,$result
    }finally{$response.Dispose()}
  }finally{$request.Dispose()}
}
function Send-AgencyFile {
  # Multipart upload with a single "file" part, as used by image and spreadsheet routes.
  param([Parameter(Mandatory)]$Client,[Parameter(Mandatory)][string]$Path,[Parameter(Mandatory)][byte[]]$Bytes,[string]$FileName='upload.bin')
  if(!$Path.StartsWith('/') -or $Path.StartsWith('//') -or $Path.Contains('://')){throw 'Use an API-relative path.'}
  $request=[System.Net.Http.HttpRequestMessage]::new([System.Net.Http.HttpMethod]::Post,$Client.Base+$Path)
  try {
    if($Client.Token){$request.Headers.Authorization=[System.Net.Http.Headers.AuthenticationHeaderValue]::new('Bearer',$Client.Token)}
    $form=[System.Net.Http.MultipartFormDataContent]::new()
    $form.Add([System.Net.Http.ByteArrayContent]::new($Bytes),'file',$FileName)
    $request.Content=$form
    $response=$Client.Http.SendAsync($request).GetAwaiter().GetResult()
    try{
      $text=$response.Content.ReadAsStringAsync().GetAwaiter().GetResult()
      if(!$response.IsSuccessStatusCode){throw "HTTP $([int]$response.StatusCode) POST $Path failed. $text"}
      $result=ConvertFrom-Json -InputObject $text -AsHashtable
      if($result.ContainsKey('data')){return ,$result.data}
      return ,$result
    }finally{$response.Dispose()}
  }finally{$request.Dispose()}
}
# Table chat. A table whose map turned scene channels on (tables.scene-chat-v1) has one channel per
# scene beside the whole table's, and one per faction while its players are in at least two
# (factionChat); the server returns only what this account may read. Name the scene or the faction on
# every send: without one a message goes to the whole table.
function Get-AgencyChannel {
  param([Parameter(Mandatory)]$Client,[Parameter(Mandatory)][string]$TableId)
  return Invoke-AgencyRequest $Client GET "/tables/$([Uri]::EscapeDataString($TableId))/channels"
}
function Get-AgencyTableHistory {
  # One page, oldest first (rolls: newest first). -TableOnly: the whole table's channel; -Scene: one scene's; -Faction: one faction's; none of them: all.
  param([Parameter(Mandatory)]$Client,[Parameter(Mandatory)][string]$TableId,[ValidateSet('messages','rolls')][string]$Kind='messages',[string]$Scene,[switch]$TableOnly,[string]$Before,[ValidateRange(1,100)][int]$Limit=50,[string]$Faction)
  if(@($Scene,$Faction,$TableOnly|Where-Object{$_}).Count -gt 1){throw 'Choose one of -Scene, -Faction and -TableOnly.'}
  $query="limit=$Limit"
  if($Scene){$query+='&scene='+[Uri]::EscapeDataString($Scene)}
  if($Faction){$query+='&faction='+[Uri]::EscapeDataString($Faction)}
  if($TableOnly){$query+='&channel=table'}
  if($Before){$query+='&before='+[Uri]::EscapeDataString($Before)}
  return Invoke-AgencyRequest $Client GET "/tables/$([Uri]::EscapeDataString($TableId))/${Kind}?$query"
}
function Send-AgencyTableMessage {
  # Keep -OperationId to retry the same message after a lost answer.
  param([Parameter(Mandatory)]$Client,[Parameter(Mandatory)][string]$TableId,[Parameter(Mandatory)][string]$Text,[string]$Scene,[string]$OperationId=[Guid]::NewGuid().ToString(),[string]$Faction)
  if($Scene -and $Faction){throw 'Choose -Scene or -Faction, not both.'}
  $body=@{text=$Text;operationId=$OperationId}
  if($Scene){$body.scene=$Scene}
  if($Faction){$body.faction=$Faction}
  return Invoke-AgencyRequest $Client POST "/tables/$([Uri]::EscapeDataString($TableId))/messages" $body
}
function Connect-Agency {
  param($Client,[string]$Email,[string]$Password)
  $session=Invoke-AgencyRequest $Client POST '/auth/login' @{email=$Email;password=$Password}
  $Client.Token=$session.token
  return $session.user
}
function Disconnect-Agency {
  param($Client)
  try{if($Client.Token){$null=Invoke-AgencyRequest $Client POST '/auth/logout' @{}}}finally{$Client.Token='';$Client.Http.Dispose()}
}

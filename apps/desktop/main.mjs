import {app,BrowserWindow,protocol,net,ipcMain,dialog,shell,session} from 'electron';
import fs from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {settings,defaults} from './settings.mjs';
const here=path.dirname(fileURLToPath(import.meta.url));
const assetRoot=app.isPackaged?path.join(here,'web'):path.resolve(here,'../web/dist');
protocol.registerSchemesAsPrivileged([{scheme:'agency',privileges:{standard:true,secure:true,supportFetchAPI:true,stream:true}}]);
let win,config=defaults;
const trusted=event=>{if(event.sender!==win?.webContents||event.senderFrame?.url.split('/').slice(0,3).join('/')!=='agency://app')throw new Error('Untrusted window');};
app.setName('AgencyOS');
app.whenReady().then(async()=>{
const configPath=path.join(app.getPath('userData'),'preferences.json');
try{config=settings(JSON.parse(await fs.readFile(configPath,'utf8')));}catch{}
const csp=()=>`default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self' ${config.server} ${config.server.replace(/^http/,'ws')} https://*.music.126.net https://music.163.com https://*.music.163.com; media-src 'self' blob: https://*.music.126.net https://music.163.com https://*.music.163.com; object-src 'none'; base-uri 'self'; frame-src 'none'`;
protocol.handle('agency',async req=>{
  const u=new URL(req.url);
  if(u.hostname!=='app')return new Response('',{status:404});
  let pathname;try{pathname=decodeURIComponent(u.pathname);}catch{return new Response('',{status:400});}
  if(pathname==='/desktop-background'){
    if(!config.background)return new Response('',{status:404});
    return net.fetch(pathToFileURL(config.background).href);
  }
  const relative=pathname.replace(/^\//,'');
  if(relative.split(/[\\/]/).some(s=>s==='..'||s.startsWith('.'))||relative.includes('\\'))return new Response('',{status:404});
  let target=path.resolve(assetRoot,relative||'index.html');
  if(!target.startsWith(assetRoot+path.sep))return new Response('',{status:404});
  try{if(!(await fs.stat(target)).isFile())throw new Error();}catch{
    if(!path.extname(pathname))target=path.join(assetRoot,'index.html');else return new Response('',{status:404});
  }
  const response=await net.fetch(pathToFileURL(target).href);
  const headers=new Headers(response.headers);headers.set('Content-Security-Policy',csp());headers.set('X-Content-Type-Options','nosniff');
  return new Response(response.body,{status:response.status,headers});
});
session.defaultSession.setPermissionRequestHandler((_w,_p,done)=>done(false));
session.defaultSession.setPermissionCheckHandler(()=>false);
ipcMain.on('desktop:bootstrap',event=>{if(event.sender!==win?.webContents)throw new Error('Untrusted window');event.returnValue={...config,background:!!config.background};});
ipcMain.handle('desktop:settings',async(event,input)=>{
  trusted(event);const next=settings({...input,background:input.background===false?null:config.background});
  const serverChanged=next.server!==config.server;config=next;
  await fs.mkdir(path.dirname(configPath),{recursive:true});await fs.writeFile(configPath,JSON.stringify(config),{mode:0o600});
  if(serverChanged){await win.webContents.session.clearStorageData();setImmediate(()=>{const previous=win;createWindow();previous.destroy();});}
  return {...config,background:!!config.background};
});
ipcMain.handle('desktop:background',async event=>{
  trusted(event);const result=await dialog.showOpenDialog(win,{properties:['openFile'],filters:[{name:'背景图片',extensions:['png','jpg','jpeg','webp']}]});
  if(result.canceled)return {cancelled:true};
  const source=result.filePaths[0];if((await fs.stat(source)).size>12*1024*1024)throw new Error('图片最大 12 MB。');
  const bytes=await fs.readFile(source);const ext=path.extname(source).toLowerCase();
  const valid=ext==='.png'?bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])):['.jpg','.jpeg'].includes(ext)?bytes[0]===255&&bytes[1]===216:ext==='.webp'&&bytes.toString('ascii',0,4)==='RIFF'&&bytes.toString('ascii',8,12)==='WEBP';
  if(!valid)throw new Error('图片格式无效。');
  const destination=path.join(app.getPath('userData'),'background'+ext);await fs.copyFile(source,destination);config={...config,background:destination};
  await fs.writeFile(configPath,JSON.stringify(config),{mode:0o600});return {cancelled:false};
});
function createWindow(){
  win=new BrowserWindow({width:1360,height:920,minWidth:900,minHeight:640,backgroundColor:'#091411',title:'AgencyOS',webPreferences:{preload:path.join(here,'preload.cjs'),contextIsolation:true,sandbox:true,nodeIntegration:false,webviewTag:false,additionalArguments:['--agency-config='+Buffer.from(JSON.stringify({...config,background:!!config.background})).toString('base64')]}});
  win.webContents.on('preload-error',(_event,_path,error)=>console.error('Preload:',error.message));
  win.removeMenu();
  win.webContents.setWindowOpenHandler(({url})=>{if(/^https?:\/\//.test(url))void shell.openExternal(url);return {action:'deny'};});
  win.webContents.on('will-navigate',(event,url)=>{if(!url.startsWith('agency://app/')){event.preventDefault();if(/^https?:\/\//.test(url))void shell.openExternal(url);}});
  void win.loadURL('agency://app/desktop');
}
createWindow();app.on('activate',()=>{if(!BrowserWindow.getAllWindows().length)createWindow();});app.on('window-all-closed',()=>{if(process.platform!=='darwin')app.quit();});

}).catch(error=>{console.error('Desktop startup failed:',error.message);app.quit();});

export const defaults = Object.freeze({server:'https://trpg.farstar.live',mode:'triangle',background:null,opacity:0.22,blur:0});
export function serverOrigin(input) {
  const u=new URL(input);
  if(u.username||u.password||u.search||u.hash||u.pathname!=='/')throw new Error('请填写服务器根地址，不含路径或登录信息。');
  if(u.protocol!=='https:'&&!(u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)))throw new Error('远程服务器必须使用 HTTPS。');
  return u.origin;
}
export function settings(input={}) {
  return {server:serverOrigin(input.server??defaults.server),mode:input.mode==='coc7'?'coc7':'triangle',background:typeof input.background==='string'?input.background:null,
    opacity:typeof input.opacity==='number'&&Number.isFinite(input.opacity)?Math.min(0.6,Math.max(0,input.opacity)):defaults.opacity,
    blur:typeof input.blur==='number'&&Number.isFinite(input.blur)?Math.min(24,Math.max(0,input.blur)):0};
}

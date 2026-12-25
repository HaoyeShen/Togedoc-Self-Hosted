// Shared profile form for the browser and the Harness renderer.
export function mountProfile(root,{load,save,sendCode,encodeAvatar,onSaved}) {
  const form=document.createElement('form');form.className='profile-editor';
  const status=document.createElement('p');status.setAttribute('role','status');status.textContent='正在读取个人资料…';
  root.replaceChildren(form,status);
  let active=true,revision=0;
  function field(label,type) {
    const wrap=document.createElement('label'),input=document.createElement('input');
    wrap.append(document.createTextNode(label),input);input.type=type;
    return {wrap,input};
  }
  function button(title,handler){
    const b=document.createElement('button');b.type='button';b.className='secondary office-button';b.textContent=title;b.onclick=handler;return b;
  }
  async function render(){
    const {user,passwordLogin,emailVerification,githubEmailVerification}=await load();
    if(!active)return;
    status.textContent='';
    const name=field('姓名','text'),email=field('登录邮箱','email'),picture=field('更换头像','file');
    name.input.required=true;name.input.maxLength=32;name.input.value=user.name;name.input.autocomplete='name';
    email.input.maxLength=120;email.input.required=!user.demo;email.input.value=user.demo?'':user.email;email.input.autocomplete='email';
    picture.input.accept='image/jpeg,image/png,image/webp';
    let avatar=user.avatar||'',working=false,encoding=false;
    const preview=document.createElement('div');preview.className='profile-avatar-preview';preview.setAttribute('aria-label','头像预览');
    const remove=button('移除头像',()=>{revision++;encoding=false;avatar='';picture.input.value='';previewAvatar();});
    function previewAvatar(){
      preview.replaceChildren();remove.disabled=!avatar;
      if(avatar){const img=document.createElement('img');img.src=avatar;img.alt='';preview.append(img);}
      else preview.textContent=Array.from(name.input.value.trim())[0]||'我';
    }
    picture.input.onchange=async()=>{
      const selected=picture.input.files[0];if(!selected)return;
      const rev=++revision;encoding=true;
      try{const img=await encodeAvatar(selected);if(active&&rev===revision){avatar=img;status.textContent='';previewAvatar();}}
      catch(e){if(active&&rev===revision){picture.input.value='';status.textContent=e.message;}}
      finally{if(rev===revision)encoding=false;}
    };
    name.input.addEventListener('input',previewAvatar);previewAvatar();
    const row=document.createElement('div');row.className='profile-picture';row.append(preview,picture.wrap,remove);
    const proof=document.createElement('div');proof.className='profile-proof';
    const password=field('当前密码','password'),code=field('新邮箱验证码','text');
    password.input.autocomplete='current-password';password.input.maxLength=128;
    code.input.inputMode='numeric';code.input.autocomplete='one-time-code';code.input.maxLength=6;code.input.pattern='[0-9]{6}';
    if(passwordLogin)proof.append(password.wrap);
    if(githubEmailVerification || !passwordLogin){
      const hint=document.createElement('p');
      hint.textContent=githubEmailVerification
        ? '请先用已绑定的 GitHub 账号登录，再在 10 分钟内改为该账号已验证的邮箱。'
        : '更换邮箱须在使用 GitHub 登录后的 10 分钟内完成。';
      proof.append(hint);
    }
    const send=button('发送验证码',async()=>{
      if(!email.input.reportValidity() || (passwordLogin && !password.input.reportValidity()))return;
      send.disabled=true;
      try{await sendCode({email:email.input.value.trim(),password:password.input.value});status.textContent='验证码已发送，有效期 10 分钟。';}
      catch(e){status.textContent=e.message;}finally{send.disabled=false;}
    });
    if(emailVerification)proof.append(send,code.wrap);
    function updateEmail(){const changed=!user.demo && email.input.value.trim().toLowerCase()!==user.email;
      proof.hidden=!changed;password.input.required=changed&&passwordLogin;code.input.required=changed&&emailVerification;
    }
    email.input.oninput=updateEmail;updateEmail();
    const submit=document.createElement('button');submit.type='submit';submit.className='primary office-button';submit.textContent='保存资料';
    form.append(row,name.wrap);if(!user.demo)form.append(email.wrap,proof);form.append(submit);
    form.onsubmit=async e=>{
      e.preventDefault();if(working)return;if(encoding){status.textContent='正在处理头像，请稍后保存。';return;}
      working=true;submit.disabled=true;
      const body={};
      if(name.input.value.trim()!==user.name)body.name=name.input.value.trim();
      if(avatar!==(user.avatar||''))body.avatar=avatar;
      if(!user.demo && email.input.value.trim().toLowerCase()!==user.email){
        body.email=email.input.value.trim();body.password=password.input.value;body.emailCode=code.input.value.trim();
      }
      try{const result=await save(body);password.input.value='';if(active)await onSaved(result.user);}
      catch(e){status.textContent=e.message;}finally{working=false;submit.disabled=false;}
    };
  }
  const start=()=>{form.replaceChildren();render().catch(e=>{if(active){status.textContent=e.message;form.append(button('重试',start));}});};
  start();
  return ()=>{active=false;revision++;};
}

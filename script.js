// 从CDN(内容分发网络)引入Supabase JS的SDK(软件开发包),createClien是SDK里面的函数
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
//读取数据库的URL,和API KEY
import { SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY } from './supabase-config.js';
//创建suoabase客户端，用于后续的登录，数据库，存储操作
const supabase = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY);
//简写 $('id') 代替 document.getElementById('id'),id就是html里的id值
const $ = (id) => document.getElementById(id);
let currentUser = null;//当前登录用户，没登陆时为null
let entries = [];//从数据库读出旅行记录的数组
let selectedPhotoFile = null;
let editingId = null;
let editingPhotoUrl = '';
let previewObjectUrl = '';
let toastTimer = null;

// 找到登陆面板,页面加载时默认收起登录面板
const authPanel = document.querySelector('.cloud-auth');
authPanel.hidden = true;

const provinces = ['北京','天津','河北','山西','内蒙古','辽宁','吉林','黑龙江','上海','江苏','浙江','安徽','福建','江西','山东','河南','湖北','湖南','广东','广西','海南','重庆','四川','贵州','云南','西藏','陕西','甘肃','青海','宁夏','新疆','台湾','香港','澳门'];

// 状态文字同时通过 toast 显示，避免登录面板收起时用户看不到任何反馈。
//把文字写入#toast（id）,加show类，CSS淡出显示（这就是底部登陆成功的显示来源）
function showToast(text) {
  const toast = $('toast');
  if (!toast) return;
  toast.textContent = text;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
}

//同时更新 #cloud-status 文字和 Toast。
//isError 为 true 时文字变红。
//因为登录面板可能收起，Toast 保证用户还能看到反馈。
function setStatus(text, isError = false) {
  $('cloud-status').textContent = text;
  $('cloud-status').style.color = isError ? '#b42318' : '';
  showToast(text);
}

function setAuthUI() {
  $('auth-signed-out').hidden = !!currentUser;
  $('auth-signed-in').hidden = !currentUser;
  $('new-entry').hidden = !currentUser;
  $('account-email').textContent = currentUser?.email || '';

  // 更新顶部管理员按钮文字
  $('admin-entry').textContent = currentUser
    ? '管理员管理'
    : '管理员登录';
}

// 点击顶部管理员按钮，展开或收起登录面板
$('admin-entry').addEventListener('click', () => {
  authPanel.hidden = !authPanel.hidden;

  if (!authPanel.hidden) {
    authPanel.scrollIntoView({
      behavior: 'smooth',
      block: 'center'
    });
  }
});

function makeText(tag, text, className) {
  const el = document.createElement(tag);
  el.textContent = text ?? '';
  if (className) el.className = className;
  return el;
}

// crypto.randomUUID() 只在 HTTPS / localhost 等安全上下文可用。
// 局域网 http 或 file:// 下用 getRandomValues 生成标准 UUID v4 作为降级方案。
function newId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  return `${Date.now().toString(16)}-${Math.random().toString(16).slice(2)}-${Math.random().toString(16).slice(2)}`;
}

// 从公开照片 URL 反推出 storage 中的对象路径，用于删除旧图。
function photoPathFromUrl(url) {
  if (!url) return '';
  const marker = '/storage/v1/object/public/travel-photos/';
  const index = url.indexOf(marker);
  return index === -1 ? '' : decodeURIComponent(url.slice(index + marker.length));
}

async function removePhotoByUrl(url) {
  const path = photoPathFromUrl(url);
  if (!path) return;
  const { error } = await supabase.storage.from('travel-photos').remove([path]);
  if (error) console.warn('删除云端照片失败：', error.message);
}

function showProvinces() {
  const counts = {};
  entries.forEach(entry => { counts[entry.province] = (counts[entry.province] || 0) + 1; });
  const list = $('province-list');
  list.replaceChildren();
  provinces.forEach(province => {
    const item = makeText('span', province, `province-item${counts[province] ? ' visited' : ''}`);
    item.appendChild(makeText('small', String(counts[province] || 0)));
    list.appendChild(item);
  });
  $('visited-province-count').textContent = Object.keys(counts).length;
}

//把 entries 数组里的每条旅行记录，渲染成页面上的卡片，更新记录数量、空状态，并刷新省份足迹。
function showEntries() {
  //获取网格数据并清空
  const grid = $('journal-grid');
  grid.replaceChildren();
  //遍历每条数据
  entries.forEach(entry => {
    const card = document.createElement('article');
    card.className = 'journal-card';
    const imageWrap = document.createElement('div');
    imageWrap.className = 'journal-image';
    if (entry.photo_url) {
      const img = document.createElement('img');
      img.src = entry.photo_url;
      img.alt = '旅行照片';
      img.loading = 'lazy';
      imageWrap.appendChild(img);
    } else {
      imageWrap.classList.add('no-photo');
      imageWrap.appendChild(makeText('span', '这段旅程暂时没有照片'));
    }
    const content = document.createElement('div');
    content.className = 'journal-content';
    content.appendChild(makeText('p', `${entry.province} · ${entry.location}`, 'location-tag'));
    content.appendChild(makeText('h3', entry.title));
    if (entry.travel_date) content.appendChild(makeText('small', entry.travel_date));
    content.appendChild(makeText('p', entry.reflection, 'journal-reflection'));
    const actions = document.createElement('div');
    actions.className = 'entry-actions';
    const edit = makeText('button', '编辑');
    edit.type = 'button';
    edit.dataset.edit = entry.id;
    const del = makeText('button', '删除');
    del.type = 'button';
    del.dataset.delete = entry.id;
    actions.append(edit, del);
    content.appendChild(actions);
    card.append(imageWrap, content);
    grid.appendChild(card);
  });
  $('entry-count').textContent = String(entries.length).padStart(2, '0');
  $('empty-state').className = entries.length === 0 ? 'empty-state visible' : 'empty-state';
  showProvinces();
}

async function loadEntries() {//async 表示异步函数，因为里面要用await等数据传回
  if (!currentUser) {
    entries = [];
    showEntries();
    return;
  }
  setStatus('正在从云端读取旅行记录……');
  //调用 Supabase 查询
  const { data, error } = await supabase
    .from('travel_entries')
    .select('*')//取所有字段
    .order('created_at', { ascending: false });//按创建时间倒叙，最新的在前
  if (error) {
    setStatus(`读取失败：${error.message}`, true);
    return;
  }
  entries = data || [];
  showEntries();//调用 showEntries() 把 entries 渲染成页面上的卡片、更新数量、空状态、省份足迹
  setStatus(`云端同步完成，共 ${entries.length} 条旅行记录。`);
}

$('login-form').addEventListener('submit', async event => {
  event.preventDefault();
  setStatus('正在登录……');
  const { error } = await supabase.auth.signInWithPassword({
    email: $('login-email').value.trim(),
    password: $('login-password').value
  });
  if (error) setStatus(`登录失败：${error.message}`, true);
});

$('logout-button').addEventListener('click', async () => {
  const { error } = await supabase.auth.signOut();
  if (error) setStatus(`退出失败：${error.message}`, true);
  else setStatus('已退出登录。');
});

function updateCharCount() {
  $('char-count').textContent = $('entry-mood').value.length;
}

function clearPreview() {
  if (previewObjectUrl) {
    URL.revokeObjectURL(previewObjectUrl);
    previewObjectUrl = '';
  }
  $('photo-preview').replaceChildren();
  $('upload-box').classList.remove('has-preview');
}

$('entry-mood').addEventListener('input', updateCharCount);

$('entry-photos').addEventListener('change', () => {
  const file = $('entry-photos').files[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    setStatus('请选择图片文件。', true);
    $('entry-photos').value = '';
    clearPreview();
    selectedPhotoFile = null;
    return;
  }
  if (file.size > 5 * 1024 * 1024) {
    setStatus('图片不能超过 5 MB，请压缩后再上传。', true);
    $('entry-photos').value = '';
    clearPreview();
    selectedPhotoFile = null;
    return;
  }
  selectedPhotoFile = file;
  clearPreview();
  previewObjectUrl = URL.createObjectURL(file);
  const img = document.createElement('img');
  img.alt = '照片预览';
  img.src = previewObjectUrl;
  $('photo-preview').appendChild(img);
  $('upload-box').classList.add('has-preview');
});

async function uploadPhoto(file) {
  if (!file) return editingPhotoUrl;
  const ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g, '') || 'jpg';
  const path = `${currentUser.id}/${newId()}.${ext}`;
  const { error } = await supabase.storage.from('travel-photos').upload(path, file, {
    cacheControl: '3600', upsert: false, contentType: file.type
  });
  if (error) throw error;
  const { data } = supabase.storage.from('travel-photos').getPublicUrl(path);
  return data.publicUrl;
}

$('entry-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!currentUser) return setStatus('请先登录。', true);
  const submit = $('entry-form').querySelector('button[type="submit"]');
  submit.disabled = true;
  setStatus('正在保存到云端……');
  try {
    const oldPhotoUrl = editingId ? editingPhotoUrl : '';
    const photoUrl = await uploadPhoto(selectedPhotoFile);
    const payload = {
      title: $('entry-title').value.trim(),
      province: $('entry-province').value,
      location: $('entry-location').value.trim(),
      travel_date: $('entry-date').value || null,
      reflection: $('entry-mood').value.trim(),
      photo_url: photoUrl,
      user_id: currentUser.id,
      updated_at: new Date().toISOString()
    };
    let result;
    if (editingId) {
      result = await supabase.from('travel_entries').update(payload).eq('id', editingId);
    } else {
      result = await supabase.from('travel_entries').insert(payload);
    }
    if (result.error) throw result.error;
    // 换新照片后删除旧照片，避免云端存储残留。
    if (oldPhotoUrl && photoUrl !== oldPhotoUrl) await removePhotoByUrl(oldPhotoUrl);
    $('entry-form').reset();
    clearPreview();
    $('edit-entry-id').value = '';
    selectedPhotoFile = null;
    editingId = null;
    editingPhotoUrl = '';
    updateCharCount();
    await loadEntries();
    $('journal').scrollIntoView({ behavior: 'smooth' });
  } catch (error) {
    setStatus(`保存失败：${error.message}`, true);
  } finally {
    submit.disabled = false;
  }
});

$('cancel-edit')?.addEventListener('click', () => resetEditor());
function resetEditor() {
  $('entry-form').reset();
  clearPreview();
  $('edit-entry-id').value = '';
  selectedPhotoFile = null;
  editingId = null;
  editingPhotoUrl = '';
  updateCharCount();
}

$('journal-grid').addEventListener('click', async event => {
  const editId = event.target.dataset.edit;
  const deleteId = event.target.dataset.delete;
  if (editId) {
    const entry = entries.find(item => String(item.id) === String(editId));
    if (!entry) return;
    editingId = entry.id;
    editingPhotoUrl = entry.photo_url || '';
    $('edit-entry-id').value = String(entry.id);
    $('entry-title').value = entry.title;
    $('entry-province').value = entry.province;
    $('entry-location').value = entry.location;
    $('entry-date').value = entry.travel_date || '';
    $('entry-mood').value = entry.reflection;
    updateCharCount();
    clearPreview();
    selectedPhotoFile = null;
    if (entry.photo_url) {
      const img = document.createElement('img');
      img.src = entry.photo_url;
      img.alt = '当前旅行照片';
      $('photo-preview').appendChild(img);
      $('upload-box').classList.add('has-preview');
    }
    $('new-entry').scrollIntoView({ behavior: 'smooth' });
  }
  if (deleteId && confirm('确定删除这条旅行记录吗？')) {
    const target = entries.find(item => String(item.id) === String(deleteId));
    const { error } = await supabase.from('travel_entries').delete().eq('id', deleteId);
    if (error) setStatus(`删除失败：${error.message}`, true);
    else {
      if (target?.photo_url) await removePhotoByUrl(target.photo_url);
      setStatus('记录已删除。');
      await loadEntries();
    }
  }
});

supabase.auth.onAuthStateChange((event, session) => {
  currentUser = session?.user || null;
  setAuthUI();

  if (currentUser) {
    // 登录成功后自动收起面板
    authPanel.hidden = true;
    // 初始会话由 init() 统一加载，避免与 getSession() 重复读取记录。
    if (event !== 'INITIAL_SESSION') loadEntries();
  } else {
    entries = [];
    showEntries();
    // 未登录时展开登录面板，方便直接登录（含页面初次打开）。
    authPanel.hidden = false;
  }
});

//页面初始化
async function init() {
  if (SUPABASE_URL.includes('在这里填写') || SUPABASE_PUBLISHABLE_KEY.includes('在这里填写')) {
    setStatus('请先打开 supabase-config.js，填入你的 Project URL 和 Publishable key。', true);
    return;
  }
  const { data, error } = await supabase.auth.getSession();
  if (error) setStatus(`初始化失败：${error.message}`, true);
  currentUser = data.session?.user || null;
  setAuthUI();
  await loadEntries();
}
init();

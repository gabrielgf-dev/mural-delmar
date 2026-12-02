const logo = document.querySelector('#brand-logo');
logo.addEventListener('load', () => {
  document.querySelector('#brand-wordmark').hidden = true;
  logo.hidden = false;
}, { once: true });
logo.src = '/logo-delmar';

const samples = [
  { id: 'mutirao', title: 'Mutirão de outubro', category: 'Mutirões', image: '', story: 'Em outubro, o Projeto Delmar realizou uma ação de coleta de lixo. Obrigado a quem participou e aos grupos Greenpeace Recife, Salve Beberibe e PPPL Brasil. Acompanhe os canais do Delmar para participar das próximas ações.' },
  { id: 'educacao', title: 'O mar como sala de aula', category: 'Educação ambiental', image: '', example: true, story: 'Uma ideia para o mural é compartilhar atividades que ajudam a entender o litoral. Um relato pode reunir fotos de uma saída de campo, espécies observadas e o que o grupo aprendeu.' },
  { id: 'comunidade', title: 'O voluntariado por dentro', category: 'Comunidade', image: '', example: true, story: 'Este exemplo mostra como o mural pode apresentar o trabalho das pessoas voluntárias, desde a recepção de quem chega até a organização de materiais e o apoio em campo.' },
];

const grid = document.querySelector('#stories');
const status = document.querySelector('#status');
const filterButtons = [...document.querySelectorAll('.filters button')];
const detail = document.querySelector('#detail');
const editor = document.querySelector('#editor');
const form = document.querySelector('#editor-form');
const editorStatus = document.querySelector('#editor-status');
let published = [];
let filter = 'Todos';

function fillImage(container, action, playable = false) {
  container.className = `story-photo theme-${samples.findIndex((sample) => sample.category === action.category)}`;
  container.replaceChildren();
  if (!action.image) return;
  if (action.mediaType?.startsWith('video/')) {
    if (!playable) return;
    const video = document.createElement('video');
    video.controls = true;
    video.playsInline = true;
    video.preload = 'metadata';
    video.src = action.image;
    container.append(video);
    return;
  }
  const image = document.createElement('img');
  image.src = action.image;
  image.alt = '';
  image.loading = 'lazy';
  image.addEventListener('error', () => image.remove(), { once: true });
  container.append(image);
}

function showStory(action) {
  fillImage(document.querySelector('#detail-image'), action, true);
  document.querySelector('#detail-title').textContent = action.title;
  document.querySelector('#detail-category').textContent = action.category + (action.example ? ' · Exemplo' : '');
  document.querySelector('#detail-story').textContent = action.story;
  detail.showModal();
}

detail.addEventListener('close', () => {
  document.querySelector('#detail-image').replaceChildren();
});

function render() {
  const actions = [...published, ...samples].filter((action) => filter === 'Todos' || action.category === filter);
  grid.replaceChildren(...actions.map((action, index) => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'card';
    card.style.setProperty('--delay', `${Math.min(index, 5) * 55}ms`);
    const image = document.createElement('span');
    fillImage(image, action);
    const copy = document.createElement('span');
    copy.className = 'card-copy';
    const category = document.createElement('span');
    category.className = 'tag';
    category.textContent = action.category + (action.example ? ' · Exemplo' : '') +
      (action.mediaType?.startsWith('video/') ? ' · Vídeo' : '');
    const title = document.createElement('strong');
    title.textContent = action.title;
    copy.append(category, title);
    card.append(image, copy);
    card.addEventListener('click', () => showStory(action));
    return card;
  }));
}

async function refresh() {
  const response = await fetch('/api/acoes');
  if (!response.ok) throw new Error('Não foi possível carregar as publicações.');
  published = await response.json();
  render();
}

async function loadPublicCover() {
  const response = await fetch('/api/capa');
  if (!response.ok) return;
  const { mediaId, mediaType } = await response.json();
  const hero = document.querySelector('.hero-photo');
  if (!mediaId) {
    hero.classList.add('hero-photo-default');
    return;
  }
  const url = `/media/${encodeURIComponent(mediaId)}`;
  if (mediaType === 'video/mp4') {
    const video = document.createElement('video');
    const button = document.querySelector('#cover-playback');
    video.muted = true;
    video.playsInline = true;
    video.loop = true;
    video.preload = 'none';
    video.hidden = true;
    const play = () => video.play().catch(() => {});
    video.addEventListener('playing', () => { video.hidden = false; button.textContent = 'Pausar capa'; });
    video.addEventListener('pause', () => { button.textContent = 'Reproduzir capa'; });
    video.addEventListener('error', () => { video.remove(); button.hidden = true; }, { once: true });
    button.addEventListener('click', () => { if (video.paused) play(); else video.pause(); });
    video.src = url;
    hero.append(video);
    button.hidden = false;
    if (!matchMedia('(prefers-reduced-motion: reduce)').matches) play();
    return;
  }
  const image = new Image();
  image.onload = () => hero.style.setProperty('--hero-photo', `url("${image.src}")`);
  image.src = url;
}

for (const button of filterButtons) {
  button.addEventListener('click', () => {
    filter = button.textContent;
    for (const other of filterButtons) other.setAttribute('aria-pressed', String(other === button));
    render();
  });
}

function initAdmin() {
  for (const id of ['public-mural', 'public-footer']) document.getElementById(id).hidden = true;
  for (const id of ['admin', 'back-to-wall']) document.getElementById(id).hidden = false;
  const login = document.querySelector('#login-form');
  const content = document.querySelector('#admin-content');
  const feedback = document.querySelector('#admin-status');
  const stories = document.querySelector('#admin-stories');
  const mediaForm = document.querySelector('#media-form');
  const mediaStatus = document.querySelector('#media-status');
  const mediaProgress = document.querySelector('#media-progress');
  const mediaList = document.querySelector('#media-list');
  const coverForm = document.querySelector('#cover-form');
  const coverSelect = coverForm.elements.mediaId;
  const coverStatus = document.querySelector('#cover-status');
  let password = '';
  let editingId = null;
  let library = [];

  async function request(path, method = 'GET', action) {
    const response = await fetch(path, {
      method,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${encodeURIComponent(password)}` },
      body: action ? JSON.stringify(action) : undefined,
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    return result;
  }

  function renderLibrary() {
    mediaList.replaceChildren(...library.map((item) => {
      const entry = document.createElement('li');
      const size = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 }).format(item.size / 1024 ** 2);
      entry.textContent = `${item.name} · ${size} MB`;
      return entry;
    }));
    const selectedCover = coverSelect.value;
    coverSelect.replaceChildren(new Option('Foto padrão', ''));
    for (const item of library) {
      if (item.type.startsWith('image/') || item.type === 'video/mp4') coverSelect.add(new Option(item.name, item.id));
    }
    coverSelect.value = selectedCover;
  }

  coverForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = coverForm.querySelector('button');
    button.disabled = true;
    coverStatus.textContent = 'Salvando capa…';
    try {
      await request('/api/capa', 'PUT', { mediaId: coverSelect.value || null });
      coverStatus.textContent = 'Capa salva.';
    } catch (error) {
      coverStatus.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });

  async function sendFile(file) {
    if (file.size > 50_000_000) throw new Error('O limite por arquivo é 50 MB.');
    const formats = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
      webp: 'image/webp', mp4: 'video/mp4', webm: 'video/webm' };
    const type = formats[file.name.split('.').pop().toLowerCase()];
    if (!type) throw new Error('Formato aceito: JPEG, PNG, WebP, MP4 ou WebM.');
    const item = { name: file.name, type, size: file.size };
    const authorization = await request('/api/admin/media/direct', 'POST', item);
    if (authorization.direct !== false) {
      await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', authorization.uploadUrl);
        xhr.setRequestHeader('Content-Type', type);
        xhr.upload.addEventListener('progress', (event) => {
          if (event.lengthComputable && event.total) mediaProgress.value = event.loaded / event.total;
        });
        xhr.addEventListener('load', () => {
          if (xhr.status >= 200 && xhr.status < 300) resolve();
          else reject(new Error('O Supabase recusou o envio (HTTP ' + xhr.status + ').'));
        });
        xhr.addEventListener('error', () => reject(new Error('A conexão com o armazenamento foi interrompida.')));
        xhr.send(file);
      });
      return request('/api/admin/media/direct', 'POST', { ...item, id: authorization.id });
    }
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/admin/media');
      xhr.responseType = 'json';
      xhr.setRequestHeader('Authorization', `Bearer ${encodeURIComponent(password)}`);
      xhr.setRequestHeader('Content-Type', type);
      xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
      xhr.upload.addEventListener('progress', (event) => {
        if (event.lengthComputable && event.total) mediaProgress.value = event.loaded / event.total;
      });
      xhr.addEventListener('load', () => {
        if (xhr.status === 201) resolve(xhr.response);
        else reject(new Error(xhr.response?.error ?? 'O envio falhou.'));
      });
      xhr.addEventListener('error', () => reject(new Error('O envio foi interrompido. Confira o espaço livre no disco e tente novamente.')));
      xhr.send(file);
    });
  }

  mediaForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const files = Array.from(mediaForm.elements.files.files);
    const button = mediaForm.querySelector('button');
    button.disabled = true;
    mediaForm.elements.files.disabled = true;
    document.querySelector('#logout').disabled = true;
    mediaProgress.hidden = false;
    const failures = [];
    try {
      for (const [index, file] of files.entries()) {
        mediaProgress.value = 0;
        mediaStatus.textContent = `Enviando ${index + 1} de ${files.length} · ${file.name}`;
        try {
          library.unshift(await sendFile(file));
          renderLibrary();
        } catch (error) {
          failures.push(`${file.name} · ${error.message}`);
        }
      }
      mediaForm.reset();
      const saved = files.length - failures.length;
      mediaStatus.textContent = `${saved} de ${files.length} arquivos enviados. ${failures.join(' ')}`.trim();
    } finally {
      mediaProgress.hidden = true;
      mediaForm.elements.files.disabled = false;
      document.querySelector('#logout').disabled = false;
      button.disabled = false;
    }
  });

  function openEditor(action) {
    form.reset();
    editingId = action?.id ?? null;
    document.querySelector('#editor-title').textContent = action ? 'Editar ação' : 'Nova ação';
    const image = form.elements.image;
    image.replaceChildren(new Option('Sem mídia', ''));
    for (const item of library) image.add(new Option(item.name, `/media/${item.id}`));
    if (action?.image && !Array.from(image.options).some((option) => option.value === action.image)) {
      image.add(new Option('Mídia atual', action.image));
    }
    if (action) {
      for (const field of ['title', 'category', 'image', 'story']) form.elements[field].value = action[field];
    }
    editorStatus.textContent = '';
    editor.showModal();
  }

  async function loadStories() {
    const actions = await request('/api/acoes');
    stories.replaceChildren();
    if (!actions.length) {
      const empty = document.createElement('li');
      empty.textContent = 'Nenhuma ação cadastrada pelo painel.';
      stories.append(empty);
    }
    for (const action of actions) {
      const row = document.createElement('li');
      const title = document.createElement('strong');
      title.textContent = action.title;
      const controls = document.createElement('div');
      controls.className = 'admin-actions';
      const edit = document.createElement('button');
      edit.className = 'outline';
      edit.textContent = 'Editar';
      edit.addEventListener('click', () => openEditor(action));
      const remove = document.createElement('button');
      remove.className = 'outline';
      remove.textContent = 'Excluir';
      remove.addEventListener('click', async () => {
        if (!window.confirm(`Excluir “${action.title}” do mural?`)) return;
        remove.disabled = true;
        try {
          await request(`/api/acoes/${action.id}`, 'DELETE');
          await loadStories();
          feedback.textContent = 'Ação excluída.';
        } catch (error) {
          feedback.textContent = error.message;
        } finally {
          remove.disabled = false;
        }
      });
      controls.append(edit, remove);
      row.append(title, controls);
      stories.append(row);
    }
  }

  login.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = login.querySelector('button');
    button.disabled = true;
    password = login.elements.password.value;
    try {
      await request('/api/admin/login', 'POST');
      const [items, cover] = await Promise.all([request('/api/admin/media'), request('/api/capa'), loadStories()]);
      library = items;
      renderLibrary();
      coverSelect.value = cover.mediaId ?? '';
      login.reset();
      login.hidden = true;
      content.hidden = false;
      feedback.textContent = '';
    } catch (error) {
      password = '';
      feedback.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
  document.querySelector('#logout').addEventListener('click', () => {
    password = '';
    content.hidden = true;
    stories.replaceChildren();
    library = [];
    mediaList.replaceChildren();
    mediaStatus.textContent = '';
    coverStatus.textContent = '';
    feedback.textContent = '';
    login.hidden = false;
    login.elements.password.focus();
  });
  document.querySelector('#publish').addEventListener('click', () => openEditor());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector('[type="submit"]');
    button.disabled = true;
    const action = Object.fromEntries(new FormData(form));
    const id = editingId;
    try {
      await request(id ? `/api/acoes/${id}` : '/api/acoes', id ? 'PUT' : 'POST', action);
      editor.close();
      feedback.textContent = id ? 'Ação atualizada.' : 'Ação publicada.';
      try { await loadStories(); }
      catch { feedback.textContent += ' Reabra o painel para atualizar a lista.'; }
    } catch (error) {
      editorStatus.textContent = error.message;
    } finally {
      button.disabled = false;
    }
  });
}

if (location.pathname === '/admin') {
  initAdmin();
} else {
  render();
  refresh().catch((error) => { status.textContent = error.message; });
  loadPublicCover().catch(() => {}); // Keep the background visible if the request fails.
}

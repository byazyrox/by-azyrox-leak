/* ============ By Azyrox Leak — interface publique & administration ============ */
/* Application monopage : routage par hash, catalogue dynamique, recherche,
   téléchargements comptabilisés, espace admin protégé par mot de passe. */

(() => {
  'use strict';

  const S = window.LeakStore;
  if (!S) {
    const view = document.getElementById('view');
    if (view) {
      view.innerHTML = '<div class="page-loader"><p>Impossible de charger l’application. Rechargez la page.</p></div>';
    }
    return;
  }

  const esc = S.escapeHTML;
  const formatNumber = S.formatNumber;
  const FALLBACK_COVER = S.DEFAULT_COVER;
  const ADMIN_PASSWORD_HASH = '9c4d7c3a61c52e265b59bfa650c6cca87a16c4cf706c092db7ff274c50f8c0df';
  const SESSION_KEY = 'azyrox_admin_session';
  const MOBILE_LOGO = 'By Azyrox Leak';
  const PATH_CATEGORY = '/categorie/';
  const PATH_SEARCH = '/recherche';
  const PATH_ADMIN = '/admin';

  const viewEl = document.getElementById('view');
  const headerEl = document.getElementById('site-header');
  const footerEl = document.getElementById('site-footer');
  const searchOverlay = document.getElementById('search-overlay');
  const searchInput = document.getElementById('search-input');
  const searchResults = document.getElementById('search-results');
  const searchAllLink = document.getElementById('search-all-link');
  const modalRoot = document.getElementById('modal-root');
  const toastRoot = document.getElementById('toast-root');
  const shortcutLabel = /Mac|iPhone|iPad|iPod/i.test(navigator.platform || '') ? '⌘K' : 'Ctrl K';

  const state = {
    route: parseRoute(),
    ui: {
      homeCategory: 'all',
      sort: 'recent',
      categorySort: 'recent',
      fileMode: 'file',
      pendingImageUrl: null
    },
    searchOpen: false,
    mobileOpen: false,
    activeModal: null,
    pendingConfirm: null,
    lastFocused: null,
    searchLastFocused: null,
    assetUrlCache: new Map(),
    assetPromiseCache: new Map(),
    busyDownloads: new Set()
  };

  /* ---------- petits utilitaires ---------- */
  function icon(name, className = '') {
    return `<svg class="icon${className ? ` ${className}` : ''}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  }

  function plural(count, singular, pluralForm = `${singular}s`) {
    return Number(count) > 1 ? pluralForm : singular;
  }

  function resourceLabel(count) {
    return `${formatNumber(count)} ${plural(count, 'ressource')}`;
  }

  function downloadLabel(count) {
    return `${formatNumber(count)} ${plural(count, 'téléchargement')}`;
  }

  function normalizeText(value) {
    return String(value ?? '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();
  }

  function parseRoute() {
    const raw = (window.location.hash || '').replace(/^#/, '');
    const cleanRaw = raw || '/';
    const splitAt = cleanRaw.indexOf('?');
    const pathPart = splitAt === -1 ? cleanRaw : cleanRaw.slice(0, splitAt);
    const queryPart = splitAt === -1 ? '' : cleanRaw.slice(splitAt + 1);
    let path = pathPart.startsWith('/') ? pathPart : `/${pathPart}`;
    path = path.replace(/\/+$/, '') || '/';
    return { path, query: new URLSearchParams(queryPart) };
  }

  function isAdminAuthed() {
    try {
      return window.sessionStorage.getItem(SESSION_KEY) === '1';
    } catch (error) {
      return false;
    }
  }

  function setAdminAuthed(value) {
    try {
      if (value) window.sessionStorage.setItem(SESSION_KEY, '1');
      else window.sessionStorage.removeItem(SESSION_KEY);
    } catch (error) {
      /* stockage de session indisponible : l’accès reste utilisable */
    }
  }

  function currentCategory() {
    if (!state.route.path.startsWith(PATH_CATEGORY)) return null;
    try {
      const slug = decodeURIComponent(state.route.path.slice(PATH_CATEGORY.length));
      return S.getCategoryBySlug(slug);
    } catch (error) {
      return null;
    }
  }

  function categoryCover(category) {
    return category && category.cover ? category.cover : FALLBACK_COVER;
  }

  function coverForLeak(leak) {
    return categoryCover(S.getCategory(leak.categoryId));
  }

  function coverImg(leak, alt = '', extraClass = '', eager = false) {
    const fallback = coverForLeak(leak);
    const assetAttributes = leak.imageKey
      ? ` data-asset-key="${esc(leak.imageKey)}" data-fallback-src="${esc(fallback)}"`
      : '';
    const classes = extraClass ? ` class="${esc(extraClass)}"` : '';
    return `<img${classes} src="${esc(fallback)}"${assetAttributes} alt="${esc(alt)}" loading="${eager ? 'eager' : 'lazy'}" decoding="async">`;
  }

  function brandMark() {
    return `<svg class="brand-mark" viewBox="0 0 36 36" aria-hidden="true">
      <rect width="36" height="36" rx="10" fill="#17171D" stroke="#2A2A31"/>
      <path d="M10.2 25.8 18 9.3l7.8 16.5" fill="none" stroke="#E3A06F" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>
      <path d="M18 14.2v11.2m0 0-3.2-3.2m3.2 3.2 3.2-3.2" fill="none" stroke="#F4F4F2" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
    </svg>`;
  }

  function brandLink(extraClass = '') {
    return `<a class="brand${extraClass ? ` ${extraClass}` : ''}" href="#/" aria-label="${MOBILE_LOGO} — Accueil">
      ${brandMark()}
      <span class="brand-name">By <strong>Azyrox Leak</strong></span>
    </a>`;
  }

  /* ---------- recherche ---------- */
  function searchLeaks(query) {
    const normalized = normalizeText(query);
    if (!normalized) return [];
    const tokens = normalized.split(/\s+/).filter(Boolean);
    const scored = [];

    S.getLeaks().forEach(leak => {
      const category = S.getCategory(leak.categoryId);
      const titleText = normalizeText(leak.title);
      const haystack = normalizeText([
        leak.title,
        leak.description || '',
        category ? category.name : '',
        leak.fileName || ''
      ].join(' '));
      if (!tokens.every(token => haystack.includes(token))) return;

      let score = 0;
      tokens.forEach(token => {
        if (titleText.startsWith(token)) score += 8;
        else if (titleText.includes(token)) score += 5;
        if (haystack.includes(token)) score += 1;
      });
      scored.push({ leak, score });
    });

    return scored
      .sort((a, b) => b.score - a.score || b.leak.downloads - a.leak.downloads || b.leak.createdAt - a.leak.createdAt)
      .map(item => item.leak);
  }

  function renderSearchResults(query) {
    const raw = String(query || '').trim();
    const normalized = normalizeText(raw);
    const allLeaks = S.getLeaks();

    if (!allLeaks.length) {
      searchResults.innerHTML = `<div class="search-empty">
        <span class="search-empty-icon">${icon('package')}</span>
        <strong>Aucune ressource en ligne</strong>
        <p>Les premiers leaks apparaîtront ici dès leur publication.</p>
      </div>`;
      searchAllLink.hidden = true;
      return;
    }

    const latest = allLeaks.slice().sort((a, b) => b.createdAt - a.createdAt);
    const searching = normalized.length >= 2;
    const matches = searching ? searchLeaks(raw) : latest;

    if (searching && !matches.length) {
      searchResults.innerHTML = `<div class="search-empty">
        <span class="search-empty-icon">${icon('search')}</span>
        <strong>Aucun résultat pour « ${esc(raw)} »</strong>
        <p>Essayez un mot-clé plus court ou parcourez les catégories.</p>
      </div>`;
      searchAllLink.hidden = true;
      return;
    }

    const visible = matches.slice(0, 6);
    const label = searching
      ? `${formatNumber(matches.length)} ${plural(matches.length, 'résultat')}`
      : (raw ? 'Derniers ajouts' : 'Suggestions');

    const rows = visible.map(leak => {
      const category = S.getCategory(leak.categoryId);
      return `<button class="search-result" type="button" data-search-result="${esc(leak.id)}">
        <span class="search-thumb">${coverImg(leak, '')}</span>
        <span class="search-result-copy">
          <strong>${esc(leak.title)}</strong>
          <span>${esc(category ? category.name : 'Sans catégorie')} · ${downloadLabel(leak.downloads)}</span>
        </span>
        ${icon('arrow-up-right', 'search-result-arrow')}
      </button>`;
    }).join('');

    searchResults.innerHTML = `<p class="search-results-label">${esc(label)}</p><div class="search-list">${rows}</div>`;

    if (searching && matches.length > 0) {
      searchAllLink.href = `#${PATH_SEARCH}?q=${encodeURIComponent(raw)}`;
      searchAllLink.hidden = false;
    } else {
      searchAllLink.hidden = true;
    }
    hydrateAssets(searchResults);
  }

  function openSearch(prefill) {
    if (state.activeModal) closeModal(false);
    if (state.mobileOpen) setMobileMenu(false);
    state.searchOpen = true;
    state.searchLastFocused = document.activeElement;
    searchOverlay.hidden = false;
    document.body.classList.add('search-open');
    const initial = typeof prefill === 'string'
      ? prefill
      : (state.route.path === PATH_SEARCH ? (state.route.query.get('q') || '') : '');
    searchInput.value = initial;
    renderSearchResults(initial);
    window.requestAnimationFrame(() => {
      searchInput.focus();
      searchInput.select();
    });
  }

  function closeSearch(restoreFocus = true) {
    if (!state.searchOpen) {
      searchOverlay.hidden = true;
      document.body.classList.remove('search-open');
      return;
    }
    state.searchOpen = false;
    searchOverlay.hidden = true;
    document.body.classList.remove('search-open');
    const target = state.searchLastFocused;
    state.searchLastFocused = null;
    if (restoreFocus && target && document.contains(target) && target.offsetParent !== null) {
      window.requestAnimationFrame(() => target.focus());
    }
  }

  function submitSearch() {
    const query = searchInput.value.trim();
    if (!query) {
      searchInput.focus();
      return;
    }
    const targetHash = `#${PATH_SEARCH}?q=${encodeURIComponent(query)}`;
    closeSearch(false);
    if (window.location.hash === targetHash) {
      state.route = parseRoute();
      renderApp({ preserveScroll: true });
    } else {
      window.location.hash = targetHash;
    }
  }

  /* ---------- en-tête & menu mobile ---------- */
  function renderHeader() {
    const categories = S.getCategories();
    const path = state.route.path;
    const activeCategory = currentCategory();
    const isHome = path === '/';
    const isAdmin = path === PATH_ADMIN;
    const isSearch = path === PATH_SEARCH;

    const desktopLinks = categories.map(category => {
      const active = Boolean(activeCategory && activeCategory.id === category.id);
      return `<a class="nav-link${active ? ' is-active' : ''}" href="#${PATH_CATEGORY}${encodeURIComponent(category.slug)}"${active ? ' aria-current="page"' : ''}>${esc(category.name)}</a>`;
    }).join('');

    const drawerLinks = categories.map(category => {
      const active = Boolean(activeCategory && activeCategory.id === category.id);
      const count = S.getLeaks().filter(leak => leak.categoryId === category.id).length;
      return `<a class="drawer-link${active ? ' is-active' : ''}" href="#${PATH_CATEGORY}${encodeURIComponent(category.slug)}"${active ? ' aria-current="page"' : ''}>
        <span>${esc(category.name)}</span><span class="drawer-link-count">${formatNumber(count)}</span>
      </a>`;
    }).join('');

    headerEl.innerHTML = `
      <header class="site-header">
        <div class="container header-inner">
          ${brandLink()}
          <nav class="desktop-nav" aria-label="Catégories du site">
            <a class="nav-link${isHome ? ' is-active' : ''}" href="#/"${isHome ? ' aria-current="page"' : ''}>Accueil</a>
            ${desktopLinks || ''}
          </nav>
          <div class="header-actions">
            <button class="search-trigger" type="button" data-open-search aria-label="Rechercher un leak">
              ${icon('search')}
              <span class="search-trigger-label">Rechercher un leak…</span>
              <kbd class="search-trigger-kbd">${esc(shortcutLabel)}</kbd>
            </button>
            <a class="admin-link${isAdmin ? ' is-active' : ''}" href="#${PATH_ADMIN}"${isAdmin ? ' aria-current="page"' : ''} aria-label="Espace administrateur">
              ${icon('lock')}<span>Admin</span>
            </a>
            <button class="icon-btn menu-btn" type="button" data-toggle-menu aria-label="Ouvrir le menu" aria-expanded="${state.mobileOpen}" aria-controls="mobile-drawer">
              ${icon(state.mobileOpen ? 'x' : 'menu')}
            </button>
          </div>
        </div>
      </header>
      <div class="mobile-drawer${state.mobileOpen ? ' is-open' : ''}" id="mobile-drawer" aria-hidden="${state.mobileOpen ? 'false' : 'true'}">
        <div class="drawer-backdrop" data-close-menu></div>
        <aside class="drawer-panel" role="dialog" aria-modal="true" aria-label="Menu de navigation">
          <div class="drawer-head">
            ${brandLink()}
            <button class="icon-btn drawer-close" type="button" data-close-menu aria-label="Fermer le menu">${icon('x')}</button>
          </div>
          <nav class="drawer-nav" aria-label="Navigation mobile">
            <a class="drawer-link${isHome ? ' is-active' : ''}" href="#/"${isHome ? ' aria-current="page"' : ''}><span>Accueil</span><span class="drawer-link-count">${formatNumber(S.getLeaks().length)}</span></a>
            ${drawerLinks}
          </nav>
          <div class="drawer-footer">
            <button class="btn btn-secondary btn-block" type="button" data-open-search>${icon('search')} Rechercher un leak</button>
            <a class="drawer-admin${isAdmin ? ' is-active' : ''}" href="#${PATH_ADMIN}">${icon('lock')} Espace administration</a>
            <p class="drawer-note">Ressources FiveM gratuites, sans inscription.</p>
          </div>
        </aside>
      </div>`;

    const desktopNav = headerEl.querySelector('.desktop-nav');
    const activeNavLink = desktopNav ? desktopNav.querySelector('.nav-link.is-active') : null;
    if (desktopNav && activeNavLink && desktopNav.scrollWidth > desktopNav.clientWidth + 1) {
      const navRect = desktopNav.getBoundingClientRect();
      const linkRect = activeNavLink.getBoundingClientRect();
      if (linkRect.left < navRect.left + 12 || linkRect.right > navRect.right - 12) {
        desktopNav.scrollLeft += (linkRect.left - navRect.left) - (navRect.width - linkRect.width) / 2;
      }
    }
  }

  function setMobileMenu(open) {
    const next = Boolean(open);
    if (next === state.mobileOpen) return;
    state.mobileOpen = next;
    document.body.classList.toggle('menu-open', next);
    renderHeader();
    window.requestAnimationFrame(() => {
      if (next) {
        const closeButton = headerEl.querySelector('.drawer-close');
        if (closeButton) closeButton.focus();
      } else {
        const menuButton = headerEl.querySelector('.menu-btn');
        if (menuButton) menuButton.focus();
      }
    });
  }

  function closeMobileMenuSilently() {
    if (!state.mobileOpen) return;
    state.mobileOpen = false;
    document.body.classList.remove('menu-open');
  }

  function renderFooter() {
    footerEl.innerHTML = `
      <footer class="site-footer">
        <div class="container footer-main">
          <div class="footer-brand">
            ${brandLink()}
            <p>Des ressources FiveM sélectionnées avec soin, 100 % gratuites et accessibles sans inscription.</p>
          </div>
          <div class="footer-columns">
            <div class="footer-column">
              <span class="footer-title">Explorer</span>
              <a href="#/">Accueil</a>
              <button type="button" data-scroll-target="latest">Derniers ajouts</button>
              <button type="button" data-scroll-target="categories">Catégories</button>
            </div>
            <div class="footer-column">
              <span class="footer-title">Espace</span>
              <button type="button" data-open-search>Recherche</button>
              <a href="#${PATH_ADMIN}">Administration</a>
            </div>
          </div>
        </div>
        <div class="container footer-bottom">
          <p>© ${new Date().getFullYear()} ${MOBILE_LOGO} — Ressources FiveM gratuites.</p>
          <p>Site communautaire non affilié à Rockstar Games ou Cfx.re. Toutes les marques appartiennent à leurs propriétaires respectifs.</p>
        </div>
      </footer>`;
  }

  /* ---------- composants publics ---------- */
  function renderEmptyState({ iconName = 'package', title, text, actionHtml = '' }) {
    return `<div class="empty-state">
      <span class="empty-icon">${icon(iconName)}</span>
      <h3>${esc(title)}</h3>
      <p>${esc(text)}</p>
      ${actionHtml ? `<div class="empty-actions">${actionHtml}</div>` : ''}
    </div>`;
  }

  function sortLeaks(list, sortMode) {
    const sorted = list.slice();
    if (sortMode === 'downloads') {
      sorted.sort((a, b) => b.downloads - a.downloads || b.createdAt - a.createdAt);
    } else if (sortMode === 'az') {
      sorted.sort((a, b) => a.title.localeCompare(b.title, 'fr', { sensitivity: 'base' }));
    } else {
      sorted.sort((a, b) => b.createdAt - a.createdAt);
    }
    return sorted;
  }

  function sortSelect(scope, value) {
    return `<label class="select-wrap sort-select">
      ${icon('filter', 'select-leading')}
      <span class="sr-only">Trier les ressources</span>
      <select data-sort="${esc(scope)}" aria-label="Trier les ressources">
        <option value="recent"${value === 'recent' ? ' selected' : ''}>Plus récents</option>
        <option value="downloads"${value === 'downloads' ? ' selected' : ''}>Plus téléchargés</option>
        <option value="az"${value === 'az' ? ' selected' : ''}>Titre A–Z</option>
      </select>
      ${icon('chevron-down', 'select-chevron')}
    </label>`;
  }

  function renderCategoryCard(category) {
    const count = S.getLeaks().filter(leak => leak.categoryId === category.id).length;
    return `<a class="category-card" href="#${PATH_CATEGORY}${encodeURIComponent(category.slug)}" aria-label="Parcourir ${esc(category.name)} — ${resourceLabel(count)}">
      <div class="category-media">
        <img src="${esc(categoryCover(category))}" alt="" loading="lazy" decoding="async">
        <span class="category-count">${resourceLabel(count)}</span>
      </div>
      <div class="category-body">
        <h3>${esc(category.name)}</h3>
        <p>${esc(category.description || 'Découvrir les ressources de cette catégorie.')}</p>
        <span class="category-link">Parcourir ${icon('arrow-right')}</span>
      </div>
    </a>`;
  }

  function renderLeakCard(leak) {
    const category = S.getCategory(leak.categoryId);
    const description = leak.description
      ? `<p class="leak-desc">${esc(leak.description)}</p>`
      : '';
    const sourceTitle = leak.sourceType === 'file' ? 'Fichier local' : 'Lien de téléchargement';
    const sourceIcon = leak.sourceType === 'file' ? 'file' : 'link';

    return `<article class="leak-card">
      <div class="leak-media">
        <button class="leak-media-btn" type="button" data-open-leak="${esc(leak.id)}" aria-label="Voir les détails de ${esc(leak.title)}">
          ${coverImg(leak, `Aperçu de ${leak.title}`)}
        </button>
        <span class="badge card-badge">${esc(category ? category.name : 'Sans catégorie')}</span>
        <span class="leak-source" title="${esc(sourceTitle)}">${icon(sourceIcon)}</span>
      </div>
      <div class="leak-body">
        <div class="leak-topline">
          <span class="leak-date">${icon('clock')} ${esc(S.timeAgo(leak.createdAt))}</span>
          <span class="leak-count">${icon('download')}<b data-download-count="${esc(leak.id)}">${formatNumber(leak.downloads)}</b></span>
        </div>
        <h3 class="leak-title"><button type="button" data-open-leak="${esc(leak.id)}">${esc(leak.title)}</button></h3>
        ${description}
        <div class="leak-actions">
          <button class="btn btn-primary btn-download" type="button" data-download="${esc(leak.id)}">
            ${icon('download')}<span>Télécharger</span>
          </button>
          <button class="icon-btn icon-btn-quiet" type="button" data-open-leak="${esc(leak.id)}" aria-label="Voir la fiche de ${esc(leak.title)}">
            ${icon('arrow-up-right')}
          </button>
        </div>
      </div>
    </article>`;
  }

  function renderFeatured(latest) {
    if (!latest) {
      return `<div class="featured-empty">
        <span class="featured-empty-icon">${icon('package')}</span>
        <span class="eyebrow">Bibliothèque</span>
        <h2>La prochaine ressource se prépare.</h2>
        <p>Les nouveaux leaks apparaîtront ici dès leur publication.</p>
      </div>`;
    }

    const category = S.getCategory(latest.categoryId);
    return `<div class="featured-stack">
      <div class="featured-ghost featured-ghost-one" aria-hidden="true"></div>
      <div class="featured-ghost featured-ghost-two" aria-hidden="true"></div>
      <article class="featured-card">
        <div class="featured-topline">
          <span class="featured-label">${icon('clock')} Dernier ajout</span>
          <span class="pill pill-accent">Gratuit</span>
        </div>
        <button class="featured-media" type="button" data-open-leak="${esc(latest.id)}" aria-label="Voir les détails de ${esc(latest.title)}">
          ${coverImg(latest, `Aperçu de ${latest.title}`, '', true)}
        </button>
        <div class="featured-body">
          <span class="badge">${esc(category ? category.name : 'Sans catégorie')}</span>
          <h2 class="featured-title"><button type="button" data-open-leak="${esc(latest.id)}">${esc(latest.title)}</button></h2>
          <div class="featured-meta">
            <span>${icon('download')}<b data-download-count="${esc(latest.id)}">${formatNumber(latest.downloads)}</b> téléchargements</span>
            <span class="meta-sep" aria-hidden="true"></span>
            <span>${esc(S.timeAgo(latest.createdAt))}</span>
          </div>
          <button class="btn btn-primary btn-block" type="button" data-download="${esc(latest.id)}">
            ${icon('download')} Télécharger
          </button>
        </div>
      </article>
    </div>`;
  }

  function renderCategoriesSection(categories) {
    return `<section class="section" id="categories" aria-labelledby="categories-title">
      <div class="container">
        <div class="section-head">
          <div class="section-heading">
            <span class="eyebrow">Explorer</span>
            <h2 id="categories-title">Catégories</h2>
          </div>
          <p class="section-lead">Choisissez un type de ressource et trouvez ce qu’il vous faut en quelques secondes.</p>
        </div>
        ${categories.length
          ? `<div class="category-grid">${categories.map(renderCategoryCard).join('')}</div>`
          : renderEmptyState({
              iconName: 'layers',
              title: 'Aucune catégorie pour le moment',
              text: 'Les catégories créées depuis l’administration apparaîtront ici automatiquement.'
            })}
      </div>
    </section>`;
  }

  function renderLatestSection() {
    const categories = S.getCategories();
    const allLeaks = S.getLeaks();

    if (state.ui.homeCategory !== 'all' && !categories.some(category => category.id === state.ui.homeCategory)) {
      state.ui.homeCategory = 'all';
    }
    if (!['recent', 'downloads', 'az'].includes(state.ui.sort)) state.ui.sort = 'recent';

    let filtered = allLeaks.slice();
    if (state.ui.homeCategory !== 'all') {
      filtered = filtered.filter(leak => leak.categoryId === state.ui.homeCategory);
    }
    filtered = sortLeaks(filtered, state.ui.sort);

    const allCount = allLeaks.length;
    const chips = [
      `<button class="chip${state.ui.homeCategory === 'all' ? ' is-active' : ''}" type="button" data-home-category="all" aria-pressed="${state.ui.homeCategory === 'all'}">Tout <span class="chip-count">${formatNumber(allCount)}</span></button>`,
      ...categories.map(category => {
        const count = allLeaks.filter(leak => leak.categoryId === category.id).length;
        const active = state.ui.homeCategory === category.id;
        return `<button class="chip${active ? ' is-active' : ''}" type="button" data-home-category="${esc(category.id)}" aria-pressed="${active}">${esc(category.name)} <span class="chip-count">${formatNumber(count)}</span></button>`;
      })
    ].join('');

    const hasActiveFilter = state.ui.homeCategory !== 'all' || state.ui.sort !== 'recent';
    let resultText;
    if (!allCount) resultText = 'Aucune ressource en ligne pour le moment.';
    else if (filtered.length === allCount) resultText = `${resourceLabel(allCount)} en ligne`;
    else resultText = `${resourceLabel(filtered.length)} sur ${formatNumber(allCount)}`;

    let content;
    if (filtered.length) {
      content = `<div class="leak-grid">${filtered.map(renderLeakCard).join('')}</div>`;
    } else if (!allCount) {
      content = renderEmptyState({
        iconName: 'package',
        title: 'La bibliothèque est vide',
        text: 'Les premières ressources seront ajoutées très bientôt. Revenez jeter un œil.'
      });
    } else {
      content = renderEmptyState({
        iconName: 'filter',
        title: 'Aucune ressource ici',
        text: 'Aucune ressource ne correspond à ce filtre pour le moment.',
        actionHtml: `<button class="btn btn-secondary" type="button" data-reset-filters>Voir toutes les ressources</button>`
      });
    }

    return `<section class="section section-latest" id="derniers-ajouts" aria-labelledby="latest-title">
      <div class="container">
        <div class="section-head">
          <div class="section-heading">
            <span class="eyebrow">Bibliothèque</span>
            <h2 id="latest-title">Derniers ajouts</h2>
          </div>
          <div class="section-tools">${sortSelect('home', state.ui.sort)}</div>
        </div>
        <div class="chip-row" role="group" aria-label="Filtrer par catégorie">${chips}</div>
        <div class="results-bar">
          <p>${esc(resultText)}</p>
          ${hasActiveFilter ? `<button class="text-btn" type="button" data-reset-filters>Réinitialiser les filtres</button>` : ''}
        </div>
        ${content}
      </div>
    </section>`;
  }

  function viewHome() {
    const totals = S.totals();
    const latest = S.getLeaks().slice().sort((a, b) => b.createdAt - a.createdAt)[0] || null;

    return `<section class="hero" aria-labelledby="hero-title">
      <div class="hero-glow" aria-hidden="true"></div>
      <div class="hero-grid-overlay" aria-hidden="true"></div>
      <div class="container hero-layout">
        <div class="hero-copy">
          <span class="eyebrow"><span class="status-dot" aria-hidden="true"></span>Ressources FiveM · 100 % gratuit</span>
          <h1 class="hero-title" id="hero-title">By <span class="text-accent">Azyrox Leak</span></h1>
          <p class="hero-sub">Ressources, packs graphiques et replaces FiveM 100 % gratuits.</p>
          <p class="hero-support">Une bibliothèque sobre et directement utilisable : téléchargez, installez, profitez.</p>
          <div class="hero-actions">
            <button class="btn btn-primary btn-lg" type="button" data-scroll-target="latest">Explorer les ressources ${icon('arrow-right')}</button>
            <button class="btn btn-secondary btn-lg" type="button" data-scroll-target="categories">Voir les catégories</button>
          </div>
          <ul class="hero-points" aria-label="Avantages">
            <li>${icon('check')} Téléchargement direct</li>
            <li>${icon('check')} Sans inscription</li>
            <li>${icon('check')} 100 % gratuit</li>
          </ul>
          <dl class="hero-stats">
            <div><dt>Ressources</dt><dd data-stat="leaks">${formatNumber(totals.leaks)}</dd></div>
            <div><dt>Catégories</dt><dd data-stat="categories">${formatNumber(totals.categories)}</dd></div>
            <div><dt>Téléchargements</dt><dd data-stat="downloads">${formatNumber(totals.downloads)}</dd></div>
          </dl>
        </div>
        <div class="hero-visual">${renderFeatured(latest)}</div>
      </div>
    </section>
    ${renderCategoriesSection(S.getCategories())}
    ${renderLatestSection()}`;
  }

  function viewCategory(category) {
    const all = S.getLeaks().filter(leak => leak.categoryId === category.id);
    if (!['recent', 'downloads', 'az'].includes(state.ui.categorySort)) state.ui.categorySort = 'recent';
    const sorted = sortLeaks(all, state.ui.categorySort);
    const downloads = all.reduce((sum, leak) => sum + (Number(leak.downloads) || 0), 0);

    return `<section class="category-hero">
      <div class="container">
        <nav class="breadcrumb" aria-label="Fil d’Ariane">
          <a href="#/">Accueil</a><span aria-hidden="true">/</span><span aria-current="page">${esc(category.name)}</span>
        </nav>
        <div class="category-hero-inner">
          <div class="category-hero-copy">
            <span class="eyebrow">Catégorie</span>
            <h1>${esc(category.name)}</h1>
            <p class="category-hero-lead">${esc(category.description || 'Retrouvez toutes les ressources de cette catégorie.')}</p>
            <div class="page-meta">
              <span>${icon('package')} ${resourceLabel(all.length)}</span>
              <span>${icon('download')} ${formatNumber(downloads)} ${plural(downloads, 'téléchargement')}</span>
            </div>
          </div>
          <div class="category-hero-media">
            <img src="${esc(categoryCover(category))}" alt="" decoding="async">
          </div>
        </div>
      </div>
    </section>
    <section class="section" aria-labelledby="category-resources-title">
      <div class="container">
        <div class="section-head">
          <div class="section-heading">
            <span class="eyebrow">Ressources</span>
            <h2 id="category-resources-title">Dans « ${esc(category.name)} »</h2>
          </div>
          ${all.length > 1 ? `<div class="section-tools">${sortSelect('category', state.ui.categorySort)}</div>` : ''}
        </div>
        ${sorted.length
          ? `<div class="leak-grid">${sorted.map(renderLeakCard).join('')}</div>`
          : renderEmptyState({
              iconName: 'package',
              title: 'Cette catégorie est encore vide',
              text: `Aucune ressource n’a été publiée dans « ${category.name} » pour le moment.`,
              actionHtml: `<button class="btn btn-secondary" type="button" data-scroll-target="latest">Voir les derniers ajouts</button>`
            })}
      </div>
    </section>`;
  }

  function viewSearch() {
    const query = (state.route.query.get('q') || '').trim();
    const results = query ? searchLeaks(query) : [];

    let content;
    if (!query) {
      content = renderEmptyState({
        iconName: 'search',
        title: 'Que cherchez-vous ?',
        text: 'Lancez une recherche par titre, catégorie ou mot-clé pour trouver rapidement un leak.',
        actionHtml: `<button class="btn btn-primary" type="button" data-open-search>${icon('search')} Ouvrir la recherche</button>`
      });
    } else if (results.length) {
      content = `<div class="leak-grid">${results.map(renderLeakCard).join('')}</div>`;
    } else {
      content = renderEmptyState({
        iconName: 'search',
        title: `Aucun résultat pour « ${query} »`,
        text: 'Essayez un mot-clé plus court, vérifiez l’orthographe ou parcourez les catégories.',
        actionHtml: `<button class="btn btn-primary" type="button" data-open-search>Nouvelle recherche</button><a class="btn btn-secondary" href="#/">Retour à l’accueil</a>`
      });
    }

    return `<section class="page-head page-head-compact">
      <div class="container">
        <nav class="breadcrumb" aria-label="Fil d’Ariane">
          <a href="#/">Accueil</a><span aria-hidden="true">/</span><span aria-current="page">Recherche</span>
        </nav>
        <span class="eyebrow">Exploration</span>
        <h1>Recherche</h1>
        <p class="page-lead">${query ? `${resourceLabel(results.length)} pour « ${esc(query)} »` : 'Trouvez la ressource qu’il vous faut en quelques secondes.'}</p>
        ${query ? `<div class="search-query-bar">
          <span class="query-pill">${icon('search')} ${esc(query)}</span>
          <button class="text-btn" type="button" data-open-search>Modifier la recherche</button>
          <a class="text-btn" href="#${PATH_SEARCH}">Effacer</a>
        </div>` : ''}
      </div>
    </section>
    <section class="section">
      <div class="container">${content}</div>
    </section>`;
  }

  function viewNotFound() {
    return `<section class="page-section">
      <div class="container narrow">
        <div class="notfound">
          <span class="eyebrow">Erreur 404</span>
          <h1>Cette page n’existe pas.</h1>
          <p>Le lien est peut-être incomplet, ou la catégorie a été déplacée.</p>
          <div class="hero-actions">
            <a class="btn btn-primary" href="#/">Retour à l’accueil</a>
            <button class="btn btn-secondary" type="button" data-open-search>Rechercher un leak</button>
          </div>
        </div>
      </div>
    </section>`;
  }

  /* ---------- espace administration ---------- */
  function viewAdminLogin() {
    return `<section class="auth-section">
      <div class="auth-glow" aria-hidden="true"></div>
      <div class="container auth-container">
        <div class="auth-card">
          <div class="auth-brand">${brandMark()}<span>By <strong>Azyrox Leak</strong></span></div>
          <div class="auth-icon">${icon('lock')}</div>
          <span class="eyebrow">Administration</span>
          <h1>Espace administration</h1>
          <p class="auth-lead">Entrez le mot de passe pour gérer les catégories, les ressources et suivre les téléchargements.</p>
          <form class="auth-form" id="admin-login-form" novalidate>
            <div class="field">
              <label for="admin-password">Mot de passe</label>
              <div class="password-field">
                ${icon('lock', 'field-leading')}
                <input id="admin-password" name="password" type="password" autocomplete="current-password" placeholder="Votre mot de passe" required aria-describedby="admin-password-error">
                <button class="field-icon" type="button" data-toggle-password aria-label="Afficher le mot de passe" aria-pressed="false">${icon('eye')}</button>
              </div>
              <p class="form-error" id="admin-password-error" role="alert" hidden></p>
            </div>
            <button class="btn btn-primary btn-lg btn-block" type="submit">Déverrouiller ${icon('arrow-right')}</button>
          </form>
          <div class="auth-note">${icon('shield')}<span>Accès réservé à l’administrateur du site.</span></div>
        </div>
        <p class="auth-back"><a class="text-link" href="#/">${icon('arrow-left')} Retour au site</a></p>
      </div>
    </section>`;
  }

  function viewAdmin() {
    const totals = S.totals();
    const categories = S.getCategories();
    const leaks = S.getLeaks();
    const sortedLeaks = leaks.slice().sort((a, b) => b.createdAt - a.createdAt);
    const average = leaks.length ? Math.round(totals.downloads / leaks.length) : 0;

    const categoryOptions = categories.length
      ? `<option value="">Choisir une catégorie</option>${categories.map(category => `<option value="${esc(category.id)}">${esc(category.name)}</option>`).join('')}`
      : '<option value="">Créez d’abord une catégorie</option>';

    const categoryRows = categories.length
      ? categories.map(category => {
          const count = leaks.filter(leak => leak.categoryId === category.id).length;
          return `<div class="category-row">
            <div class="category-row-info">
              <span class="category-row-icon">${icon('layers')}</span>
              <div>
                <strong>${esc(category.name)}</strong>
                <span>${resourceLabel(count)} · ${esc(category.slug)}</span>
              </div>
            </div>
            <button class="icon-btn icon-btn-danger" type="button" data-delete-category="${esc(category.id)}" aria-label="Supprimer la catégorie ${esc(category.name)}" title="Supprimer la catégorie">${icon('trash')}</button>
          </div>`;
        }).join('')
      : `<div class="panel-empty">${icon('layers')}<p>Aucune catégorie pour le moment.</p></div>`;

    const leakRows = sortedLeaks.length
      ? sortedLeaks.map(leak => {
          const category = S.getCategory(leak.categoryId);
          return `<tr>
            <td data-label="Ressource">
              <div class="table-resource">
                <span class="table-thumb">${coverImg(leak, '')}</span>
                <div>
                  <strong>${esc(leak.title)}</strong>
                  <span>${esc(leak.sourceType === 'file' ? (leak.fileName || 'Fichier local') : 'Lien de téléchargement')}</span>
                </div>
              </div>
            </td>
            <td data-label="Catégorie">${category ? `<span class="badge badge-table">${esc(category.name)}</span>` : '<span class="muted">Sans catégorie</span>'}</td>
            <td data-label="Téléchargements">
              <span class="table-downloads">${icon('download')}<b data-download-count="${esc(leak.id)}">${formatNumber(leak.downloads)}</b></span>
            </td>
            <td data-label="Ajoutée"><span class="table-date">${esc(S.formatDate(leak.createdAt))}</span></td>
            <td data-label="Actions">
              <div class="table-actions">
                <button class="icon-btn" type="button" data-open-leak="${esc(leak.id)}" aria-label="Voir la fiche de ${esc(leak.title)}" title="Voir la fiche">${icon('eye')}</button>
                <button class="icon-btn icon-btn-danger" type="button" data-delete-leak="${esc(leak.id)}" aria-label="Supprimer ${esc(leak.title)}" title="Supprimer">${icon('trash')}</button>
              </div>
            </td>
          </tr>`;
        }).join('')
      : `<tr class="table-empty-row"><td colspan="5"><div class="panel-empty">${icon('package')}<p>Aucune ressource en ligne. Ajoutez votre premier leak depuis le formulaire ci-dessus.</p></div></td></tr>`;

    return `<section class="admin-head">
      <div class="container">
        <nav class="breadcrumb" aria-label="Fil d’Ariane">
          <a href="#/">Accueil</a><span aria-hidden="true">/</span><span aria-current="page">Administration</span>
        </nav>
        <div class="admin-head-row">
          <div>
            <span class="eyebrow">Administration</span>
            <h1>Tableau de bord</h1>
            <p class="page-lead">Gérez votre bibliothèque et suivez l’activité du site en temps réel.</p>
          </div>
          <button class="btn btn-secondary" type="button" data-admin-logout>${icon('log-out')} Se déconnecter</button>
        </div>
      </div>
    </section>
    <section class="section admin-section">
      <div class="container">
        <div class="stats-grid">
          <article class="stat-card stat-card-accent">
            <div class="stat-card-head"><span>Téléchargements totaux</span><span class="stat-card-icon">${icon('chart')}</span></div>
            <strong class="stat-value" data-stat="downloads">${formatNumber(totals.downloads)}</strong>
            <p>Depuis la mise en ligne du site</p>
          </article>
          <article class="stat-card">
            <div class="stat-card-head"><span>Ressources en ligne</span><span class="stat-card-icon">${icon('package')}</span></div>
            <strong class="stat-value" data-stat="leaks">${formatNumber(totals.leaks)}</strong>
            <p>Fichiers et liens publiés</p>
          </article>
          <article class="stat-card">
            <div class="stat-card-head"><span>Catégories</span><span class="stat-card-icon">${icon('layers')}</span></div>
            <strong class="stat-value" data-stat="categories">${formatNumber(totals.categories)}</strong>
            <p>Visibles dans le menu public</p>
          </article>
          <article class="stat-card">
            <div class="stat-card-head"><span>Moyenne par ressource</span><span class="stat-card-icon">${icon('download')}</span></div>
            <strong class="stat-value">${formatNumber(average)}</strong>
            <p>Téléchargements moyens</p>
          </article>
        </div>

        <div class="admin-grid">
          <section class="panel" aria-labelledby="category-manager-title">
            <div class="panel-head">
              <div>
                <h2 id="category-manager-title">Catégories</h2>
                <p>Créez ou supprimez les catégories visibles sur le site.</p>
              </div>
              <span class="panel-badge">${formatNumber(categories.length)}</span>
            </div>
            <form class="stack-form" id="category-form" novalidate>
              <div class="field">
                <label for="category-name">Nom de la catégorie</label>
                <input id="category-name" name="name" type="text" maxlength="32" placeholder="Ex. Pack Graphique" autocomplete="off" required>
              </div>
              <div class="field">
                <label for="category-description">Description <span class="label-optional">Optionnel</span></label>
                <textarea id="category-description" name="description" rows="2" maxlength="140" placeholder="Une courte description affichée sur la carte…"></textarea>
              </div>
              <p class="form-error" id="category-error" role="alert" hidden></p>
              <button class="btn btn-primary" type="submit">${icon('folder-plus')} Créer la catégorie</button>
            </form>
            <div class="panel-divider" aria-hidden="true"></div>
            <div class="category-list" aria-label="Catégories existantes">${categoryRows}</div>
          </section>

          <section class="panel" aria-labelledby="leak-form-title">
            <div class="panel-head">
              <div>
                <h2 id="leak-form-title">Ajouter un leak</h2>
                <p>Publiez une nouvelle ressource dans la catégorie de votre choix.</p>
              </div>
            </div>
            <form class="stack-form" id="leak-form" novalidate>
              <div class="field">
                <label for="leak-category">Catégorie</label>
                <div class="select-wrap">
                  <select id="leak-category" name="categoryId" required${categories.length ? '' : ' disabled'}>${categoryOptions}</select>
                  ${icon('chevron-down', 'select-chevron')}
                </div>
              </div>
              <div class="field">
                <label for="leak-title">Titre de la ressource</label>
                <input id="leak-title" name="title" type="text" maxlength="80" placeholder="Ex. Pack d’icônes minimalistes" autocomplete="off" required>
              </div>
              <div class="field">
                <label for="leak-description">Description <span class="label-optional">Optionnel</span></label>
                <textarea id="leak-description" name="description" rows="3" maxlength="300" placeholder="Une courte présentation de la ressource…"></textarea>
              </div>
              <fieldset class="field fieldset-reset">
                <legend>Fichier à télécharger</legend>
                <div class="segmented" role="group" aria-label="Type de source">
                  <button class="segment${state.ui.fileMode === 'file' ? ' is-active' : ''}" type="button" data-file-mode="file" aria-pressed="${state.ui.fileMode === 'file'}">${icon('upload')} Fichier local</button>
                  <button class="segment${state.ui.fileMode === 'link' ? ' is-active' : ''}" type="button" data-file-mode="link" aria-pressed="${state.ui.fileMode === 'link'}">${icon('link')} Lien externe</button>
                </div>
                <div class="source-panel" data-source-panel="file"${state.ui.fileMode === 'file' ? '' : ' hidden'}>
                  <label class="upload-zone" for="leak-file">
                    <span class="upload-icon">${icon('upload')}</span>
                    <span class="upload-copy"><strong>Choisir un fichier</strong><span>ZIP, RAR, 7Z, LUA, TXT… jusqu’à ${Math.round(S.MAX_FILE_BYTES / (1024 * 1024))} Mo</span></span>
                    <input id="leak-file" name="file" type="file" hidden>
                  </label>
                  <p class="file-selection" id="leak-file-meta" hidden></p>
                  <p class="field-hint">${S.getMode() === 'local'
                    ? 'Stockage local : privilégiez un fichier de moins de 3 Mo ou un lien.'
                    : 'Le fichier reste stocké dans ce navigateur, pas sur un serveur distant.'}</p>
                </div>
                <div class="source-panel" data-source-panel="link"${state.ui.fileMode === 'link' ? '' : ' hidden'}>
                  <div class="input-leading">
                    ${icon('link')}
                    <input id="leak-url" name="url" type="url" placeholder="https://exemple.com/fichier.zip" autocomplete="url" inputmode="url">
                  </div>
                  <p class="field-hint">Le bouton « Télécharger » redirigera vers ce lien.</p>
                </div>
              </fieldset>
              <div class="field">
                <label for="leak-image">Image de présentation <span class="label-optional">Optionnel</span></label>
                <div class="image-field-row">
                  <label class="image-pick" for="leak-image">${icon('image')}<span>Choisir une image</span><input id="leak-image" name="image" type="file" accept="image/*" hidden></label>
                  <div class="image-preview" id="leak-image-preview" hidden>
                    <img alt="Aperçu de l’image sélectionnée">
                    <button class="image-clear" type="button" data-clear-image aria-label="Retirer l’image">${icon('x')}</button>
                  </div>
                </div>
                <p class="field-hint">JPG, PNG, WebP ou SVG · ${Math.round(S.MAX_IMAGE_BYTES / (1024 * 1024))} Mo max.</p>
              </div>
              <p class="form-error" id="leak-error" role="alert" hidden></p>
              <button class="btn btn-primary btn-block" type="submit" id="leak-submit"${categories.length ? '' : ' disabled'}>${icon('plus')} Publier la ressource</button>
            </form>
          </section>
        </div>

        <section class="panel table-panel" aria-labelledby="table-title">
          <div class="panel-head">
            <div>
              <h2 id="table-title">Suivi des téléchargements</h2>
              <p>Chaque ressource publiée, sa catégorie et son nombre exact de téléchargements.</p>
            </div>
            <span class="panel-badge">${resourceLabel(leaks.length)}</span>
          </div>
          <div class="table-wrap">
            <table class="admin-table">
              <thead>
                <tr>
                  <th scope="col">Ressource</th>
                  <th scope="col">Catégorie</th>
                  <th scope="col">Téléchargements</th>
                  <th scope="col">Ajoutée</th>
                  <th scope="col"><span class="sr-only">Actions</span></th>
                </tr>
              </thead>
              <tbody>${leakRows}</tbody>
            </table>
          </div>
        </section>
      </div>
    </section>`;
  }

  /* ---------- rendu global ---------- */
  function updateDocumentTitle() {
    let title = 'By Azyrox Leak — Ressources FiveM gratuites';
    if (state.route.path === '/') {
      title = 'By Azyrox Leak — Ressources FiveM gratuites';
    } else if (state.route.path === PATH_SEARCH) {
      const query = (state.route.query.get('q') || '').trim();
      title = `${query ? `Recherche : ${query}` : 'Recherche'} — By Azyrox Leak`;
    } else if (state.route.path === PATH_ADMIN) {
      title = 'Administration — By Azyrox Leak';
    } else if (state.route.path.startsWith(PATH_CATEGORY)) {
      const category = currentCategory();
      title = category ? `${category.name} — By Azyrox Leak` : 'Catégorie introuvable — By Azyrox Leak';
    } else {
      title = 'Page introuvable — By Azyrox Leak';
    }
    document.title = title;
  }

  function renderMain() {
    if (state.route.path === '/') {
      viewEl.innerHTML = viewHome();
    } else if (state.route.path === PATH_SEARCH) {
      viewEl.innerHTML = viewSearch();
    } else if (state.route.path === PATH_ADMIN) {
      viewEl.innerHTML = isAdminAuthed() ? viewAdmin() : viewAdminLogin();
    } else if (state.route.path.startsWith(PATH_CATEGORY)) {
      const category = currentCategory();
      viewEl.innerHTML = category ? viewCategory(category) : viewNotFound();
    } else {
      viewEl.innerHTML = viewNotFound();
    }
    hydrateAssets(viewEl);
  }

  function renderApp({ preserveScroll = false } = {}) {
    const scrollY = window.scrollY;
    renderHeader();
    renderMain();
    updateDocumentTitle();
    if (preserveScroll) {
      window.requestAnimationFrame(() => window.scrollTo(0, scrollY));
    }
  }

  /* ---------- images stockées ---------- */
  function resolveAssetUrl(key) {
    if (state.assetUrlCache.has(key)) return Promise.resolve(state.assetUrlCache.get(key));
    if (state.assetPromiseCache.has(key)) return state.assetPromiseCache.get(key);

    const promise = S.getAsset(key)
      .then(blob => {
        if (!blob) throw new Error('Ressource introuvable');
        const url = URL.createObjectURL(blob);
        state.assetUrlCache.set(key, url);
        return url;
      })
      .finally(() => {
        state.assetPromiseCache.delete(key);
      });

    state.assetPromiseCache.set(key, promise);
    return promise;
  }

  function hydrateAssets(root = document) {
    if (!root || typeof root.querySelectorAll !== 'function') return;
    const images = Array.from(root.querySelectorAll('img[data-asset-key]'));
    images.forEach(img => {
      if (img.dataset.assetHydrating === '1') return;
      const key = img.dataset.assetKey;
      if (!key) return;
      img.dataset.assetHydrating = '1';
      resolveAssetUrl(key)
        .then(url => {
          if (!img.isConnected) return;
          img.src = url;
          img.removeAttribute('data-asset-key');
          delete img.dataset.assetHydrating;
        })
        .catch(() => {
          const fallback = img.dataset.fallbackSrc || FALLBACK_COVER;
          img.src = fallback;
          img.removeAttribute('data-asset-key');
          delete img.dataset.assetHydrating;
        });
    });
  }

  function cleanupAssetCache() {
    const used = new Set();
    S.getLeaks().forEach(leak => {
      if (leak.imageKey) used.add(leak.imageKey);
      if (leak.fileKey) used.add(leak.fileKey);
    });
    for (const [key, url] of Array.from(state.assetUrlCache.entries())) {
      if (!used.has(key)) {
        URL.revokeObjectURL(url);
        state.assetUrlCache.delete(key);
      }
    }
  }

  /* ---------- notifications ---------- */
  function showToast(message, type = 'success') {
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
    const iconName = type === 'error' ? 'alert' : (type === 'info' ? 'info' : 'check');
    toast.innerHTML = `<span class="toast-icon">${icon(iconName)}</span><span>${esc(message)}</span>`;
    toastRoot.appendChild(toast);

    while (toastRoot.children.length > 3) toastRoot.firstElementChild.remove();
    window.requestAnimationFrame(() => toast.classList.add('is-visible'));
    window.setTimeout(() => {
      toast.classList.remove('is-visible');
      window.setTimeout(() => toast.remove(), 280);
    }, 3600);
  }

  /* ---------- fenêtres modales ---------- */
  function getFocusable(container) {
    if (!container) return [];
    return Array.from(container.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'))
      .filter(element => element.offsetParent !== null);
  }

  function mountModal(html) {
    state.lastFocused = document.activeElement;
    modalRoot.innerHTML = html;
    document.body.classList.add('modal-open');
    hydrateAssets(modalRoot);
    window.requestAnimationFrame(() => {
      const dialog = modalRoot.querySelector('[role="dialog"]');
      const focusable = getFocusable(dialog);
      const target = focusable[0] || dialog;
      if (target && typeof target.focus === 'function') target.focus();
    });
  }

  function closeModal(restoreFocus = true) {
    if (!modalRoot.innerHTML) return;
    modalRoot.innerHTML = '';
    document.body.classList.remove('modal-open');
    state.activeModal = null;
    state.pendingConfirm = null;
    const target = state.lastFocused;
    state.lastFocused = null;
    if (restoreFocus && target && document.contains(target) && target.offsetParent !== null) {
      window.requestAnimationFrame(() => target.focus());
    }
  }

  function openLeakModal(id) {
    const leak = S.getLeak(id);
    if (!leak) {
      showToast('Cette ressource est introuvable.', 'error');
      return;
    }
    const category = S.getCategory(leak.categoryId);
    state.activeModal = { type: 'leak', leakId: id };

    const sourceBlock = leak.sourceType === 'file'
      ? `<div class="modal-info-item">
          <span>Fichier</span>
          <strong>${esc(leak.fileName || 'Fichier local')}</strong>
          ${leak.fileSize ? `<small>${esc(S.formatBytes(leak.fileSize))}</small>` : ''}
        </div>`
      : `<div class="modal-info-item">
          <span>Source</span>
          <strong>Lien de téléchargement</strong>
          <small>Redirection sécurisée</small>
        </div>`;

    const note = leak.sourceType === 'file'
      ? 'Le fichier se télécharge directement depuis le stockage de ce navigateur.'
      : 'Vous serez redirigé vers le lien de téléchargement fourni par l’administrateur.';

    mountModal(`<div class="modal-layer">
      <div class="modal-backdrop" data-close-modal></div>
      <article class="leak-modal" role="dialog" aria-modal="true" aria-labelledby="leak-modal-title">
        <button class="modal-close" type="button" data-close-modal aria-label="Fermer la fiche">${icon('x')}</button>
        <div class="leak-modal-media">${coverImg(leak, `Aperçu de ${leak.title}`, '', true)}</div>
        <div class="leak-modal-body">
          <div class="modal-meta">
            <span class="badge">${esc(category ? category.name : 'Sans catégorie')}</span>
            <span class="modal-date">${icon('clock')} ${esc(S.timeAgo(leak.createdAt))}</span>
          </div>
          <h2 id="leak-modal-title">${esc(leak.title)}</h2>
          <p class="modal-desc">${esc(leak.description || 'Aucune description n’a été ajoutée pour cette ressource.')}</p>
          <div class="modal-info-grid">
            <div class="modal-info-item modal-info-highlight">
              <span>Téléchargements</span>
              <strong data-download-count="${esc(leak.id)}">${formatNumber(leak.downloads)}</strong>
              <small>Compteur en temps réel</small>
            </div>
            ${sourceBlock}
          </div>
          <div class="modal-actions">
            <button class="btn btn-primary btn-lg" type="button" data-download="${esc(leak.id)}">
              ${icon('download')} Télécharger
            </button>
            <button class="btn btn-secondary btn-lg" type="button" data-close-modal>Fermer</button>
          </div>
          <p class="modal-note">${icon('info')} ${esc(note)}</p>
        </div>
      </article>
    </div>`);
  }

  function openConfirm({ title, message, confirmLabel, onConfirm }) {
    state.pendingConfirm = onConfirm;
    state.activeModal = { type: 'confirm' };
    mountModal(`<div class="modal-layer">
      <div class="modal-backdrop" data-close-modal></div>
      <div class="confirm-card" role="dialog" aria-modal="true" aria-labelledby="confirm-title" aria-describedby="confirm-message">
        <span class="confirm-icon">${icon('alert')}</span>
        <h2 id="confirm-title">${esc(title)}</h2>
        <p id="confirm-message">${esc(message)}</p>
        <div class="confirm-actions">
          <button class="btn btn-secondary" type="button" data-close-modal>Annuler</button>
          <button class="btn btn-danger-solid" type="button" data-confirm-action>${esc(confirmLabel)}</button>
        </div>
      </div>
    </div>`);
  }

  /* ---------- téléchargements ---------- */
  function updateDownloadIndicators(leakId) {
    const leak = S.getLeak(leakId);
    if (!leak) return;
    const counts = Array.from(document.querySelectorAll('[data-download-count]'));
    counts.forEach(node => {
      if (node.dataset.downloadCount === leak.id) node.textContent = formatNumber(leak.downloads);
    });
    const totals = S.totals();
    document.querySelectorAll('[data-stat="downloads"]').forEach(node => {
      node.textContent = formatNumber(totals.downloads);
    });
  }

  function setDownloadBusy(trigger, busy) {
    if (!trigger) return;
    trigger.disabled = busy;
    trigger.classList.toggle('is-busy', busy);
    if (busy) trigger.setAttribute('aria-busy', 'true');
    else trigger.removeAttribute('aria-busy');
  }

  function triggerBlobDownload(blob, fileName) {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName || 'ressource-azyrox';
    anchor.target = '_blank';
    anchor.rel = 'noopener';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 15000);
  }

  function triggerLinkOpen(url, fileName) {
    let parsed;
    try {
      parsed = new URL(url, window.location.href);
    } catch (error) {
      parsed = null;
    }
    const sameOrigin = Boolean(parsed && parsed.origin === window.location.origin);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    if (sameOrigin) {
      const fallbackName = (() => {
        try {
          return decodeURIComponent(parsed.pathname.split('/').pop() || '');
        } catch (error) {
          return '';
        }
      })();
      const downloadName = fileName || fallbackName;
      if (downloadName) anchor.download = downloadName;
    }
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }

  async function handleDownload(id, trigger) {
    if (state.busyDownloads.has(id)) return;
    const leak = S.getLeak(id);
    if (!leak) {
      showToast('Cette ressource est introuvable.', 'error');
      return;
    }

    const hasFile = Boolean(leak.fileKey);
    const hasUrl = Boolean(leak.url);
    if (!hasFile && !hasUrl) {
      showToast('Aucun fichier n’est associé à cette ressource.', 'error');
      return;
    }

    state.busyDownloads.add(id);
    setDownloadBusy(trigger, true);

    try {
      if (hasFile && (leak.sourceType === 'file' || !hasUrl)) {
        const blob = await S.getAsset(leak.fileKey);
        if (!blob) {
          throw new Error('Le fichier local est introuvable. Il a peut-être été supprimé du stockage du navigateur.');
        }
        const result = await S.incrementDownloads(id);
        if (!result.ok) throw new Error(result.error || 'Impossible de mettre à jour le compteur.');
        updateDownloadIndicators(id);
        triggerBlobDownload(blob, leak.fileName || 'ressource-azyrox');
        showToast('Téléchargement démarré.');
      } else if (hasUrl) {
        triggerLinkOpen(leak.url, leak.fileName);
        const result = await S.incrementDownloads(id);
        if (result.ok) {
          updateDownloadIndicators(id);
          showToast('Le lien de téléchargement s’est ouvert.');
        } else {
          showToast('Le lien s’est ouvert, mais le compteur n’a pas pu être mis à jour.', 'error');
        }
      }
    } catch (error) {
      showToast(error && error.message ? error.message : 'Impossible de lancer le téléchargement.', 'error');
    } finally {
      state.busyDownloads.delete(id);
      setDownloadBusy(trigger, false);
    }
  }

  /* ---------- actions d’administration ---------- */
  function setFormError(id, message) {
    const node = document.getElementById(id);
    if (!node) return;
    if (message) {
      node.textContent = message;
      node.hidden = false;
    } else {
      node.textContent = '';
      node.hidden = true;
    }
  }

  function setButtonBusy(button, busy, label = 'Traitement…') {
    if (!button) return;
    if (busy) {
      if (!button.dataset.originalHtml) button.dataset.originalHtml = button.innerHTML;
      button.disabled = true;
      button.classList.add('is-busy');
      button.setAttribute('aria-busy', 'true');
      button.innerHTML = `<span class="spinner" aria-hidden="true"></span><span>${esc(label)}</span>`;
    } else {
      button.disabled = false;
      button.classList.remove('is-busy');
      button.removeAttribute('aria-busy');
      if (button.dataset.originalHtml) {
        button.innerHTML = button.dataset.originalHtml;
        delete button.dataset.originalHtml;
      }
    }
  }

  async function sha256Hex(value) {
    if (window.crypto && window.crypto.subtle && window.TextEncoder) {
      const bytes = new TextEncoder().encode(value);
      const digest = await window.crypto.subtle.digest('SHA-256', bytes);
      return Array.from(new Uint8Array(digest)).map(byte => byte.toString(16).padStart(2, '0')).join('');
    }
    return null;
  }

  async function handleAdminLogin(form) {
    if (form.dataset.busy === '1') return;
    const input = form.elements.password;
    const errorNode = document.getElementById('admin-password-error');
    const password = input ? input.value : '';
    if (errorNode) {
      errorNode.textContent = '';
      errorNode.hidden = true;
    }
    if (!password) {
      if (errorNode) {
        errorNode.textContent = 'Entrez le mot de passe pour continuer.';
        errorNode.hidden = false;
      }
      if (input) input.focus();
      return;
    }

    const button = form.querySelector('button[type="submit"]');
    form.dataset.busy = '1';
    setButtonBusy(button, true, 'Vérification…');

    try {
      await new Promise(resolve => window.setTimeout(resolve, 320));
      const hash = await sha256Hex(password);
      const valid = hash ? hash === ADMIN_PASSWORD_HASH : password === 'byazyroxleak';
      if (valid) {
        setAdminAuthed(true);
        form.dataset.busy = '';
        renderApp();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        showToast('Bienvenue dans l’administration.');
        return;
      }
      setButtonBusy(button, false);
      form.dataset.busy = '';
      if (errorNode) {
        errorNode.textContent = 'Mot de passe incorrect. Réessayez.';
        errorNode.hidden = false;
      }
      form.classList.remove('shake');
      void form.offsetWidth;
      form.classList.add('shake');
      if (input) {
        input.value = '';
        input.focus();
      }
    } catch (error) {
      setButtonBusy(button, false);
      form.dataset.busy = '';
      if (errorNode) {
        errorNode.textContent = 'La vérification a échoué. Réessayez.';
        errorNode.hidden = false;
      }
    }
  }

  function discardPendingImage() {
    if (state.ui.pendingImageUrl) {
      URL.revokeObjectURL(state.ui.pendingImageUrl);
      state.ui.pendingImageUrl = null;
    }
  }

  function logoutAdmin() {
    setAdminAuthed(false);
    discardPendingImage();
    renderApp({ preserveScroll: false });
    window.scrollTo({ top: 0, behavior: 'smooth' });
    showToast('Vous êtes déconnecté de l’administration.', 'info');
  }

  async function handleCategorySubmit(form) {
    if (form.dataset.busy === '1') return;
    const nameInput = form.elements.name;
    const descriptionInput = form.elements.description;
    const name = nameInput ? nameInput.value : '';
    const description = descriptionInput ? descriptionInput.value : '';
    setFormError('category-error', '');

    if (name.trim().length < 2) {
      setFormError('category-error', 'Le nom doit contenir au moins 2 caractères.');
      if (nameInput) nameInput.focus();
      return;
    }

    const button = form.querySelector('button[type="submit"]');
    form.dataset.busy = '1';
    setButtonBusy(button, true, 'Création…');

    const result = await S.addCategory({ name, description });
    form.dataset.busy = '';
    if (!result.ok) {
      setFormError('category-error', result.error || 'Impossible de créer la catégorie.');
      setButtonBusy(button, false);
      if (nameInput) nameInput.focus();
      return;
    }

    discardPendingImage();
    renderApp({ preserveScroll: true });
    showToast(`Catégorie « ${result.category.name} » créée.`);
  }

  async function handleLeakSubmit(form) {
    if (form.dataset.busy === '1') return;
    const categorySelect = form.elements.categoryId;
    const titleInput = form.elements.title;
    const descriptionInput = form.elements.description;
    const categoryId = categorySelect ? categorySelect.value : '';
    const title = titleInput ? titleInput.value : '';
    const description = descriptionInput ? descriptionInput.value : '';
    setFormError('leak-error', '');

    if (!categoryId) {
      setFormError('leak-error', 'Choisissez une catégorie pour cette ressource.');
      if (categorySelect) categorySelect.focus();
      return;
    }
    if (title.trim().length < 2) {
      setFormError('leak-error', 'Le titre doit contenir au moins 2 caractères.');
      if (titleInput) titleInput.focus();
      return;
    }

    const sourceType = state.ui.fileMode === 'link' ? 'link' : 'file';
    let url = '';
    let fileBlob = null;
    let fileName = '';

    if (sourceType === 'file') {
      const fileInput = form.querySelector('#leak-file');
      const file = fileInput && fileInput.files ? fileInput.files[0] : null;
      if (!file) {
        setFormError('leak-error', 'Sélectionnez un fichier local à publier, ou choisissez « Lien externe ».');
        const zone = form.querySelector('.upload-zone');
        if (zone && typeof zone.focus === 'function') zone.focus();
        return;
      }
      if (file.size > S.MAX_FILE_BYTES) {
        setFormError('leak-error', `Le fichier dépasse la limite de ${Math.round(S.MAX_FILE_BYTES / (1024 * 1024))} Mo.`);
        return;
      }
      if (S.getMode() === 'local' && file.size > S.LOCAL_FILE_LIMIT) {
        setFormError('leak-error', 'Le stockage local est limité : choisissez un fichier de moins de 3 Mo ou utilisez un lien.');
        return;
      }
      fileBlob = file;
      fileName = file.name;
    } else {
      const urlInput = form.querySelector('#leak-url');
      url = urlInput ? urlInput.value.trim() : '';
      if (!url) {
        setFormError('leak-error', 'Entrez un lien de téléchargement.');
        if (urlInput) urlInput.focus();
        return;
      }
    }

    const imageInput = form.querySelector('#leak-image');
    const imageBlob = imageInput && imageInput.files ? imageInput.files[0] : null;
    if (imageBlob) {
      if (imageBlob.type && !imageBlob.type.startsWith('image/')) {
        setFormError('leak-error', 'L’image de présentation doit être un fichier image.');
        return;
      }
      if (imageBlob.size > S.MAX_IMAGE_BYTES) {
        setFormError('leak-error', `L’image dépasse la limite de ${Math.round(S.MAX_IMAGE_BYTES / (1024 * 1024))} Mo.`);
        return;
      }
    }

    const button = document.getElementById('leak-submit');
    form.dataset.busy = '1';
    setButtonBusy(button, true, 'Publication…');

    const result = await S.addLeak({
      categoryId,
      title,
      description,
      sourceType,
      url,
      fileBlob,
      fileName,
      imageBlob,
      imageName: imageBlob ? imageBlob.name : ''
    });

    form.dataset.busy = '';
    if (!result.ok) {
      setFormError('leak-error', result.error || 'Impossible de publier la ressource.');
      setButtonBusy(button, false);
      return;
    }

    if (state.ui.pendingImageUrl) {
      URL.revokeObjectURL(state.ui.pendingImageUrl);
      state.ui.pendingImageUrl = null;
    }
    renderApp({ preserveScroll: true });
    showToast('Ressource publiée. Elle est maintenant visible sur le site.');
  }

  function setFileMode(mode) {
    const next = mode === 'link' ? 'link' : 'file';
    state.ui.fileMode = next;
    const form = document.getElementById('leak-form');
    if (!form) return;
    form.querySelectorAll('[data-file-mode]').forEach(button => {
      const active = button.dataset.fileMode === next;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    form.querySelectorAll('[data-source-panel]').forEach(panel => {
      panel.hidden = panel.dataset.sourcePanel !== next;
    });
    setFormError('leak-error', '');
  }

  function handleFileSelection(input) {
    const meta = document.getElementById('leak-file-meta');
    const file = input.files && input.files[0];
    if (!file) {
      if (meta) {
        meta.hidden = true;
        meta.textContent = '';
      }
      return;
    }
    const limit = S.getMode() === 'local' ? Math.min(S.MAX_FILE_BYTES, S.LOCAL_FILE_LIMIT) : S.MAX_FILE_BYTES;
    if (file.size > limit) {
      setFormError('leak-error', S.getMode() === 'local'
        ? 'Le stockage local est limité : choisissez un fichier de moins de 3 Mo ou utilisez un lien.'
        : `Le fichier dépasse la limite de ${Math.round(S.MAX_FILE_BYTES / (1024 * 1024))} Mo.`);
      input.value = '';
      if (meta) {
        meta.hidden = true;
        meta.textContent = '';
      }
      return;
    }
    if (meta) {
      meta.hidden = false;
      meta.innerHTML = `${icon('file')}<span>${esc(file.name)}</span><span>${esc(S.formatBytes(file.size))}</span>`;
    }
    setFormError('leak-error', '');
  }

  function clearImageSelection() {
    discardPendingImage();
    const preview = document.getElementById('leak-image-preview');
    if (preview) {
      preview.hidden = true;
      const img = preview.querySelector('img');
      if (img) img.removeAttribute('src');
    }
    const input = document.getElementById('leak-image');
    if (input) input.value = '';
  }

  function handleImageSelection(input) {
    const preview = document.getElementById('leak-image-preview');
    const file = input.files && input.files[0];

    if (state.ui.pendingImageUrl) {
      URL.revokeObjectURL(state.ui.pendingImageUrl);
      state.ui.pendingImageUrl = null;
    }

    if (!file) {
      if (preview) preview.hidden = true;
      return;
    }
    if (file.type && !file.type.startsWith('image/')) {
      setFormError('leak-error', 'Choisissez une image au format JPG, PNG, WebP ou SVG.');
      input.value = '';
      if (preview) preview.hidden = true;
      return;
    }
    if (file.size > S.MAX_IMAGE_BYTES) {
      setFormError('leak-error', `L’image dépasse la limite de ${Math.round(S.MAX_IMAGE_BYTES / (1024 * 1024))} Mo.`);
      input.value = '';
      if (preview) preview.hidden = true;
      return;
    }

    state.ui.pendingImageUrl = URL.createObjectURL(file);
    if (preview) {
      preview.hidden = false;
      const img = preview.querySelector('img');
      if (img) img.src = state.ui.pendingImageUrl;
    }
    setFormError('leak-error', '');
  }

  function requestCategoryDelete(id) {
    const category = S.getCategory(id);
    if (!category) return;
    const count = S.getLeaks().filter(leak => leak.categoryId === id).length;
    const message = count > 0
      ? `« ${category.name} » contient ${resourceLabel(count)}. ${count > 1 ? 'Elles seront également supprimées' : 'Elle sera également supprimée'} du site. Cette action est irréversible.`
      : `« ${category.name} » sera retirée du menu et des filtres du site. Cette action est irréversible.`;
    openConfirm({
      title: 'Supprimer cette catégorie ?',
      message,
      confirmLabel: count > 0 ? 'Supprimer la catégorie et ses ressources' : 'Supprimer la catégorie',
      onConfirm: async () => {
        const result = await S.deleteCategory(id);
        if (!result.ok) {
          showToast(result.error || 'Suppression impossible.', 'error');
          return;
        }
        cleanupAssetCache();
        if (state.ui.homeCategory === id) state.ui.homeCategory = 'all';
        discardPendingImage();
        renderApp({ preserveScroll: true });
        showToast(`Catégorie « ${category.name} » supprimée.`);
      }
    });
  }

  function requestLeakDelete(id) {
    const leak = S.getLeak(id);
    if (!leak) return;
    openConfirm({
      title: 'Supprimer cette ressource ?',
      message: `« ${leak.title} » sera retirée du site public ainsi que du suivi des téléchargements. Cette action est irréversible.`,
      confirmLabel: 'Supprimer la ressource',
      onConfirm: async () => {
        const result = await S.deleteLeak(id);
        if (!result.ok) {
          showToast(result.error || 'Suppression impossible.', 'error');
          return;
        }
        cleanupAssetCache();
        renderApp({ preserveScroll: true });
        showToast('Ressource supprimée.');
      }
    });
  }

  /* ---------- navigation & défilement ---------- */
  function scrollToSection(target) {
    const map = { latest: 'derniers-ajouts', categories: 'categories' };
    const elementId = map[target] || target;
    if (state.route.path !== '/') {
      const targetHash = '#/';
      if (window.location.hash === targetHash) {
        state.route = parseRoute();
        renderApp();
      } else {
        window.location.hash = targetHash;
      }
      window.setTimeout(() => {
        const element = document.getElementById(elementId);
        if (element) element.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
      return;
    }
    const element = document.getElementById(elementId);
    if (element) element.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function handleRouteChange() {
    state.route = parseRoute();
    if (state.mobileOpen) {
      closeMobileMenuSilently();
      renderHeader();
    }
    closeSearch(false);
    closeModal(false);
    renderApp();
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }

  function resetHomeFilters() {
    state.ui.homeCategory = 'all';
    state.ui.sort = 'recent';
    renderMain();
    hydrateAssets(viewEl);
  }

  /* ---------- événements ---------- */
  document.addEventListener('click', event => {
    const rawTarget = event.target;
    const target = rawTarget instanceof Element ? rawTarget : null;
    if (!target) return;

    const closeSearchTrigger = target.closest('[data-close-search]');
    if (closeSearchTrigger) {
      closeSearch();
      return;
    }

    const openSearchTrigger = target.closest('[data-open-search]');
    if (openSearchTrigger) {
      event.preventDefault();
      openSearch();
      return;
    }

    const closeMenuTrigger = target.closest('[data-close-menu]');
    if (closeMenuTrigger) {
      setMobileMenu(false);
      return;
    }

    const menuTrigger = target.closest('[data-toggle-menu]');
    if (menuTrigger) {
      setMobileMenu(!state.mobileOpen);
      return;
    }

    const scrollTrigger = target.closest('[data-scroll-target]');
    if (scrollTrigger) {
      event.preventDefault();
      if (state.mobileOpen) {
        closeMobileMenuSilently();
        renderHeader();
      }
      scrollToSection(scrollTrigger.dataset.scrollTarget);
      return;
    }

    const resetTrigger = target.closest('[data-reset-filters]');
    if (resetTrigger) {
      resetHomeFilters();
      return;
    }

    const homeCategoryTrigger = target.closest('[data-home-category]');
    if (homeCategoryTrigger) {
      state.ui.homeCategory = homeCategoryTrigger.dataset.homeCategory || 'all';
      renderMain();
      hydrateAssets(viewEl);
      return;
    }

    const openLeakTrigger = target.closest('[data-open-leak]');
    if (openLeakTrigger) {
      event.preventDefault();
      openLeakModal(openLeakTrigger.dataset.openLeak);
      return;
    }

    const downloadTrigger = target.closest('[data-download]');
    if (downloadTrigger) {
      event.preventDefault();
      handleDownload(downloadTrigger.dataset.download, downloadTrigger);
      return;
    }

    const closeModalTrigger = target.closest('[data-close-modal]');
    if (closeModalTrigger) {
      closeModal();
      return;
    }

    const confirmTrigger = target.closest('[data-confirm-action]');
    if (confirmTrigger) {
      const action = state.pendingConfirm;
      closeModal(false);
      if (typeof action === 'function') action();
      return;
    }

    const deleteCategoryTrigger = target.closest('[data-delete-category]');
    if (deleteCategoryTrigger) {
      requestCategoryDelete(deleteCategoryTrigger.dataset.deleteCategory);
      return;
    }

    const deleteLeakTrigger = target.closest('[data-delete-leak]');
    if (deleteLeakTrigger) {
      requestLeakDelete(deleteLeakTrigger.dataset.deleteLeak);
      return;
    }

    const logoutTrigger = target.closest('[data-admin-logout]');
    if (logoutTrigger) {
      logoutAdmin();
      return;
    }

    const passwordTrigger = target.closest('[data-toggle-password]');
    if (passwordTrigger) {
      const input = document.getElementById('admin-password');
      if (!input) return;
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      passwordTrigger.setAttribute('aria-pressed', String(show));
      passwordTrigger.setAttribute('aria-label', show ? 'Masquer le mot de passe' : 'Afficher le mot de passe');
      passwordTrigger.innerHTML = icon(show ? 'eye-off' : 'eye');
      input.focus();
      return;
    }

    const fileModeTrigger = target.closest('[data-file-mode]');
    if (fileModeTrigger) {
      setFileMode(fileModeTrigger.dataset.fileMode);
      return;
    }

    const clearImageTrigger = target.closest('[data-clear-image]');
    if (clearImageTrigger) {
      event.preventDefault();
      clearImageSelection();
      setFormError('leak-error', '');
      return;
    }

    const searchResultTrigger = target.closest('[data-search-result]');
    if (searchResultTrigger) {
      event.preventDefault();
      const leakId = searchResultTrigger.dataset.searchResult;
      closeSearch(false);
      openLeakModal(leakId);
      return;
    }

    const hashLink = target.closest('a[href^="#/"]');
    if (hashLink) {
      event.preventDefault();
      const href = hashLink.getAttribute('href');
      if (state.searchOpen) closeSearch(false);
      if (state.mobileOpen) setMobileMenu(false);
      if (window.location.hash === href || (href === '#/' && !window.location.hash)) {
        state.route = parseRoute();
        renderApp({ preserveScroll: href !== '#/' });
        if (href === '#/') window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        window.location.hash = href;
      }
    }
  });

  document.addEventListener('submit', event => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.id === 'admin-login-form') {
      event.preventDefault();
      handleAdminLogin(form);
    } else if (form.id === 'category-form') {
      event.preventDefault();
      handleCategorySubmit(form);
    } else if (form.id === 'leak-form') {
      event.preventDefault();
      handleLeakSubmit(form);
    } else if (form.id === 'search-form') {
      event.preventDefault();
      submitSearch();
    }
  });

  document.addEventListener('input', event => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    if (target.id === 'search-input') {
      renderSearchResults(target.value);
      return;
    }
    if (target.id === 'category-name') {
      setFormError('category-error', '');
      return;
    }
    if (target.id === 'admin-password') {
      setFormError('admin-password-error', '');
      return;
    }
    if (target.id === 'leak-title' || target.id === 'leak-description' || target.id === 'leak-url') {
      setFormError('leak-error', '');
    }
  });

  document.addEventListener('change', event => {
    const target = event.target;
    if (!(target instanceof Element)) return;

    if (target.matches('[data-sort]')) {
      const mode = target.value;
      const allowed = ['recent', 'downloads', 'az'];
      if (target.dataset.sort === 'category') {
        state.ui.categorySort = allowed.includes(mode) ? mode : 'recent';
      } else {
        state.ui.sort = allowed.includes(mode) ? mode : 'recent';
      }
      renderMain();
      hydrateAssets(viewEl);
      return;
    }
    if (target.id === 'leak-file') {
      handleFileSelection(target);
      return;
    }
    if (target.id === 'leak-image') {
      handleImageSelection(target);
    }
  });

  function isTypingTarget(element) {
    if (!(element instanceof Element)) return false;
    const tag = element.tagName.toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || element.isContentEditable;
  }

  document.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      if (state.searchOpen) {
        event.preventDefault();
        closeSearch();
        return;
      }
      if (modalRoot.innerHTML) {
        event.preventDefault();
        closeModal();
        return;
      }
      if (state.mobileOpen) {
        event.preventDefault();
        setMobileMenu(false);
        return;
      }
    }

    if (event.key === 'Tab') {
      const container = state.searchOpen
        ? searchOverlay.querySelector('.search-panel')
        : (modalRoot.innerHTML ? modalRoot.querySelector('[role="dialog"]') : null);
      if (!container) return;
      const focusable = getFocusable(container);
      if (!focusable.length) {
        event.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
      return;
    }

    if ((event.metaKey || event.ctrlKey) && (event.key === 'k' || event.key === 'K')) {
      event.preventDefault();
      if (state.searchOpen) searchInput.focus();
      else openSearch();
      return;
    }

    if (event.key === '/' && !state.searchOpen && !modalRoot.innerHTML && !isTypingTarget(document.activeElement)) {
      event.preventDefault();
      openSearch();
    }
  });

  window.addEventListener('hashchange', handleRouteChange);

  /* ---------- démarrage ---------- */
  async function boot() {
    try {
      await S.init();
    } catch (error) {
      console.error('By Azyrox Leak — initialisation', error);
      viewEl.innerHTML = `<section class="page-section"><div class="container narrow"><div class="notfound">
        <span class="eyebrow">Erreur</span>
        <h1>Impossible de charger les données.</h1>
        <p>Rechargez la page pour réessayer. Si le problème persiste, vérifiez que le stockage du navigateur est disponible.</p>
        <div class="hero-actions"><button class="btn btn-primary" type="button" onclick="window.location.reload()">Recharger</button></div>
      </div></div></section>`;
      return;
    }

    state.route = parseRoute();
    renderFooter();
    renderApp();

    S.subscribe(() => {
      if (modalRoot.innerHTML) closeModal(false);
      if (state.searchOpen) renderSearchResults(searchInput.value);
      discardPendingImage();
      renderApp({ preserveScroll: true });
    });

    window.addEventListener('beforeunload', () => {
      for (const url of state.assetUrlCache.values()) URL.revokeObjectURL(url);
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
})();

/* Site institucional do SigmaPi: links do painel, galeria de telas, menu e formulário de orçamento. */
(function () {
  var cfg = window.SIGMAPI_CONFIG || {};
  var painel = (cfg.painelUrl || 'https://167-172-20-184.sslip.io').replace(/\/+$/, '');
  var api = (cfg.apiUrl || '').replace(/\/+$/, '');

  document.querySelectorAll('[data-painel]').forEach(function (a) {
    a.href = painel;
  });
  // Documentação técnica da API (Swagger do painel) e exemplos com o endereço real.
  document.querySelectorAll('[data-docs]').forEach(function (a) {
    a.href = painel + '/docs';
    a.target = '_blank';
    a.rel = 'noopener';
  });
  document.querySelectorAll('[data-host]').forEach(function (el) {
    el.textContent = painel.replace(/^https?:\/\//, '');
  });
  document.querySelectorAll('[data-copy]').forEach(function (b) {
    b.addEventListener('click', function () {
      var el = document.getElementById(b.dataset.copy);
      if (!el || !navigator.clipboard) return;
      navigator.clipboard.writeText(el.textContent).then(
        function () {
          b.textContent = 'Copiado';
          setTimeout(function () {
            b.textContent = 'Copiar';
          }, 1500);
        },
        function () {},
      );
    });
  });
  var ano = document.getElementById('ano');
  if (ano) ano.textContent = String(new Date().getFullYear());

  // Contatos opcionais (WhatsApp e e-mail comercial)
  var digits = String(cfg.whatsapp || '').replace(/\D/g, '');
  var waText = encodeURIComponent('Olá! Vim pelo site do SigmaPi e quero saber mais.');
  var contacts = [];
  if (digits) {
    var wa = document.getElementById('wa');
    wa.href = 'https://wa.me/' + digits + '?text=' + waText;
    wa.hidden = false;
    contacts.push('<a href="https://wa.me/' + digits + '?text=' + waText + '" target="_blank" rel="noopener"><svg class="ic"><use href="#i-chat"/></svg> WhatsApp</a>');
  }
  if (cfg.email) {
    var mail = String(cfg.email).replace(/[<>"']/g, '');
    contacts.push('<a href="mailto:' + mail + '"><svg class="ic"><use href="#i-mail"/></svg> ' + mail + '</a>');
  }
  ['contact', 'footer-contact'].forEach(function (id) {
    var el = document.getElementById(id);
    if (el) el.innerHTML = contacts.join('');
  });

  // Menu no celular
  var btn = document.querySelector('.menu-btn');
  var nav = document.getElementById('nav');
  btn.addEventListener('click', function () {
    var open = document.body.classList.toggle('menu-open');
    btn.setAttribute('aria-expanded', String(open));
  });
  nav.addEventListener('click', function (e) {
    if (e.target.tagName === 'A') document.body.classList.remove('menu-open');
  });

  // Barra do topo fica sólida ao rolar
  var top = document.querySelector('.topbar');
  var onScroll = function () {
    top.classList.toggle('scrolled', window.scrollY > 10);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  // Galeria de telas
  var img = document.getElementById('shot');
  var cap = document.getElementById('shot-cap');
  var tabs = img ? document.querySelectorAll('.tabs [data-shot]') : [];
  tabs.forEach(function (t) {
    t.addEventListener('click', function () {
      tabs.forEach(function (x) {
        x.setAttribute('aria-selected', String(x === t));
      });
      img.classList.add('fading');
      var next = new Image();
      next.onload = function () {
        img.src = next.src;
        img.alt = t.textContent + ' do painel SigmaPi';
        img.classList.remove('fading');
      };
      next.src = 'assets/prints/' + t.dataset.shot + '.webp';
      cap.textContent = t.dataset.cap;
    });
  });

  // Aparecer ao rolar
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (e) {
          if (e.isIntersecting) {
            e.target.classList.add('in');
            io.unobserve(e.target);
          }
        });
      },
      { threshold: 0.12 },
    );
    document.querySelectorAll('.feature, .method, .aud, .int, .wl-item, .steps li, .section-head, .rateio-shot, .gallery').forEach(function (el) {
      el.classList.add('reveal');
      io.observe(el);
    });
  }

  // Formulário de orçamento
  var form = document.getElementById('form-orcamento');
  var msg = document.getElementById('form-msg');
  if (!form) return;
  form.addEventListener('submit', function (e) {
    e.preventDefault();
    msg.className = 'form-msg';
    var fd = new FormData(form);
    var name = String(fd.get('name') || '').trim();
    var email = String(fd.get('email') || '').trim();
    if (name.length < 2) return fail('Informe seu nome.', 'name');
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Informe um e-mail válido.', 'email');
    var count = function (k) {
      var v = String(fd.get(k) || '').replace(/\D/g, '');
      return v ? Math.min(1000000, Number(v)) : undefined;
    };
    var body = {
      name: name,
      email: email,
      phone: String(fd.get('phone') || '').trim() || undefined,
      company: String(fd.get('company') || '').trim() || undefined,
      profile: fd.get('profile') || undefined,
      city: String(fd.get('city') || '').trim() || undefined,
      units: count('units'),
      condominiums: count('condominiums'),
      measurementTypes: fd.getAll('measurementTypes'),
      utilities: fd.getAll('utilities'),
      message: String(fd.get('message') || '').trim() || undefined,
      website: String(fd.get('website') || '') || undefined,
      source: 'site' + (location.search ? ' ' + location.search.slice(0, 100) : ''),
    };
    // Prévia (cfg.previa): mostra o resultado sem enviar nada.
    if (cfg.previa) return done();
    var submit = form.querySelector('button[type=submit]');
    submit.disabled = true;
    submit.dataset.label = submit.dataset.label || submit.innerHTML;
    submit.textContent = 'Enviando…';
    fetch(api + '/api/public/orcamentos', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) {
        if (r.ok) return;
        return r.json().then(
          function (j) {
            var m = j && j.message;
            throw new Error(Array.isArray(m) ? m[0] : m || 'Não foi possível enviar agora.');
          },
          function () {
            throw new Error('Não foi possível enviar agora.');
          },
        );
      })
      .then(done)
      .catch(function (err) {
        fail(err.message + (digits ? ' Se preferir, fale com a gente pelo WhatsApp.' : ' Tente de novo em instantes.'));
      })
      .finally(function () {
        if (!form.classList.contains('sent')) {
          submit.disabled = false;
          submit.innerHTML = submit.dataset.label;
        }
      });

    function done() {
      form.classList.add('sent');
      form.innerHTML =
        '<div class="sent-box"><span class="f-ic"><svg class="ic"><use href="#i-check"/></svg></span><h3>Pedido recebido!</h3><p>Obrigado, ' +
        name.split(' ')[0].replace(/[<>&"']/g, '') +
        '. Vamos responder em até um dia útil no e-mail informado.' +
        (cfg.previa ? ' (Prévia: nada foi enviado.)' : '') +
        '</p></div>';
    }

    function fail(text, field) {
      msg.textContent = text;
      msg.className = 'form-msg error';
      if (field) form.elements[field].focus();
    }
  });
})();

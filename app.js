/* Kumanda: PC Kontrol botu için Telegram Mini App.
   Güvenli mod: Telegram.WebApp.sendData ile komut gönderir (bot.py'deki tüm kurallar geçerli).
   Canlı mod: davet butonuyla açılır, uçtan uca şifreli WebSocket (kripto.js). */
(function () {
  'use strict';
  const TG = window.Telegram && window.Telegram.WebApp;
  const $ = (id) => document.getElementById(id);
  const SURUM = 1;

  // ------------------------------------------------------------ yardımcılar
  function el(etiket, ozellik, ...cocuklar) {
    const e = document.createElement(etiket);
    if (ozellik) for (const [k, v] of Object.entries(ozellik)) {
      if (k === 'sinif') e.className = v;
      else if (k === 'tikla') e.addEventListener('click', v);
      else if (v !== undefined && v !== null) e.setAttribute(k, v);
    }
    for (const c of cocuklar) if (c !== null && c !== undefined) e.append(c instanceof Node ? c : String(c));
    return e;
  }
  let bildirimZaman = 0;
  function bildir(metin, sure = 2200) {
    const b = $('bildirim');
    b.textContent = metin;
    b.classList.remove('gizli');
    clearTimeout(bildirimZaman);
    bildirimZaman = setTimeout(() => b.classList.add('gizli'), sure);
  }
  function titret(tur = 'light') { try { TG && TG.HapticFeedback && TG.HapticFeedback.impactOccurred(tur); } catch (e) { /* yok */ } }
  function onayla(metin) {
    return new Promise((res) => {
      if (TG && TG.showConfirm && TG.isVersionAtLeast && TG.isVersionAtLeast('6.2')) TG.showConfirm(metin, (ok) => res(!!ok));
      else res(window.confirm(metin));
    });
  }

  // ------------------------------------------------------------ mod (güvenli / canlı)
  const hashParam = new URLSearchParams((location.hash || '').replace(/^#/, ''));
  const kc = hashParam.get('kc');
  if (kc) {                       // davet adres çubuğunda/geçmişte kalmasın
    hashParam.delete('kc');
    try { history.replaceState(null, '', location.pathname + location.search + (hashParam.toString() ? '#' + hashParam : '')); } catch (e) { /* yok */ }
  }
  const CANLI = !!kc;
  let kanal = null, ws = null, canliHazir = false;

  // ------------------------------------------------------------ alt sayfa (form)
  let altCoz = null;
  function altSayfa({ baslik, aciklama, alanlar, tamam = 'Gönder' }) {
    return new Promise((res) => {
      $('alt-baslik').textContent = baslik;
      $('alt-aciklama').textContent = aciklama || '';
      const kap = $('alt-alanlar');
      kap.replaceChildren();
      const girdiler = {};
      for (const a of alanlar) {
        kap.append(el('label', { for: 'f-' + a.ad }, a.etiket));
        let g;
        if (a.tur === 'cok') g = el('textarea', { id: 'f-' + a.ad, placeholder: a.ornek || '' });
        else if (a.tur === 'kod') g = el('input', { id: 'f-' + a.ad, inputmode: 'numeric', autocomplete: 'one-time-code', maxlength: '6', pattern: '[0-9]*', sinif: 'kod-girdi', placeholder: '••••••' });
        else if (a.tur === 'pin') g = el('input', { id: 'f-' + a.ad, type: 'password', inputmode: 'numeric', autocomplete: 'off', maxlength: '6', pattern: '[0-9]*', sinif: a.bosOlabilir ? 'pin-girdi' : 'kod-girdi', placeholder: '••••••' });
        else g = el('input', { id: 'f-' + a.ad, type: a.tur === 'sifre' ? 'password' : (a.tur === 'sayi' ? 'number' : 'text'), placeholder: a.ornek || '', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
        if (a.deger) g.value = a.deger;
        girdiler[a.ad] = g;
        kap.append(g);
      }
      $('alt-tamam').textContent = tamam;
      $('perde').classList.remove('gizli');
      $('sayfa-alt').classList.remove('gizli');
      const ilk = alanlar.length ? girdiler[alanlar[0].ad] : null;
      if (ilk) setTimeout(() => ilk.focus(), 50);
      altCoz = (ok) => {
        $('perde').classList.add('gizli');
        $('sayfa-alt').classList.add('gizli');
        altCoz = null;
        if (!ok) return res(null);
        const sonuc = {};
        for (const a of alanlar) sonuc[a.ad] = girdiler[a.ad].value;
        res(sonuc);
      };
    });
  }
  $('alt-vazgec').addEventListener('click', () => altCoz && altCoz(false));
  $('perde').addEventListener('click', () => altCoz && altCoz(false));
  $('alt-tamam').addEventListener('click', () => {
    if (!altCoz) return;
    for (const g of $('alt-alanlar').querySelectorAll('.kod-girdi')) {
      if (!/^\d{6}$/.test(g.value.trim())) { bildir('Kod ve PIN 6 rakam olmalı'); return; }
    }
    for (const g of $('alt-alanlar').querySelectorAll('.pin-girdi')) {
      if (g.value.trim() && !/^\d{6}$/.test(g.value.trim())) { bildir('PIN 6 rakam olmalı'); return; }
    }
    altCoz(true);
  });

  // ------------------------------------------------------------ komut gönderme
  async function komut(o) {
    // o: { k, g?, sor?, kod?, onay?, ... }
    let g = o.g || '';
    let kod, pin;
    if (o.onay && !(await onayla(o.onay))) return;
    if (o.sor || o.kod) {
      const alanlar = [];
      if (o.sor) alanlar.push({ ad: 'g', etiket: o.sor, tur: o.tur, ornek: o.ornek, deger: o.deger });
      if (o.kod) {
        alanlar.push({ ad: 'kod', etiket: 'Authenticator\'daki YENİ kod', tur: 'kod' });
        alanlar.push({ ad: 'pin', etiket: o.k === 'giris' ? 'PIN (ilk kez belirleyeceksen boş bırak, bot sohbette sorar)' : 'PIN', tur: 'pin', bosOlabilir: true });
      }
      const s = await altSayfa({ baslik: o.ad || ('/' + o.k), aciklama: o.kod ? 'Bu işlem tehlikeli sayılır, yeni kod ister.' : o.aciklama, alanlar });
      if (!s) return;
      if (o.sor) {
        const v = o.tur === 'cok' || o.tur === 'sifre' ? s.g : s.g.trim();
        g = o.on ? (o.on + ' ' + v).trim() : v;
        if (!g && !o.bosOlabilir) { bildir('Boş bırakılamaz'); return; }
      }
      if (o.kod) { kod = s.kod.trim(); pin = (s.pin || '').trim(); }
    }
    const istek = { v: SURUM, k: o.k, g };
    if (kod) istek.kod = kod;
    if (kod && pin) istek.pin = pin;
    if (o.no) Object.assign(istek, { no: o.no, tus: o.tus || 'sol' });
    titret();
    if (CANLI) {
      if (!canliHazir) { bildir('Canlı bağlantı hazır değil'); return; }
      gonderCanli(Object.assign({ t: 'komut' }, istek));
      return;
    }
    const veri = JSON.stringify(istek);
    if (veri.length > 4000) { bildir('Metin çok uzun'); return; }
    if (!TG || !TG.sendData || (TG.initDataUnsafe && TG.initDataUnsafe.query_id)) {
      bildir('Kumanda\'yı sohbetin altındaki 🎛 Kumanda butonundan aç.', 4000);
      return;
    }
    TG.sendData(veri);          // Telegram bota iletir, uygulama kapanır, sonuç sohbete gelir
  }

  // ------------------------------------------------------------ sekmeler ve butonlar
  const TEHLIKE = { kod: true };
  const SEKMELER = [
    { id: 'ana', ad: 'Ana', ikon: '🏠', bolumler: [
      { baslik: 'Ekran', butonlar: [
        { ad: 'Ekran görüntüsü', ikon: '📸', k: 'ekran' },
        { ad: 'Numaralı ekran', ikon: '🔢', k: 't' },
        { ad: 'Yazıları numarala', ikon: '🔤', k: 't', g: 'yazi' },
        { ad: 'Durum', ikon: '📊', k: 'durum' },
        { ad: 'Pencereler', ikon: '🪟', k: 'pencereler' },
        { ad: 'İnce ayar tıkla', ikon: '🎯', k: 'ince' },
      ] },
      { baslik: 'Numaraya tıkla', ozel: 'numara' },
      { baslik: 'Ses ve medya', izgara: 'dort', butonlar: [
        { ad: 'Kıs', ikon: '🔉', k: 'seskis' }, { ad: 'Sessiz', ikon: '🔇', k: 'sessiz' },
        { ad: 'Aç', ikon: '🔊', k: 'sesac' }, { ad: 'Ses %', ikon: '🎚', k: 'ses', sor: 'Ses seviyesi (0-100)', tur: 'sayi', ornek: '40' },
        { ad: 'Önceki', ikon: '⏮', k: 'onceki' }, { ad: 'Oynat', ikon: '⏯', k: 'oynat' },
        { ad: 'Sonraki', ikon: '⏭', k: 'sonraki' },
      ] },
      { baslik: 'Kilit', butonlar: [
        { ad: 'Perde + kilit', ikon: '⬛', k: 'kilitle' },
        { ad: 'Klavye/fare kilitle', ikon: '⌨️', k: 'girdikilit' },
        { ad: 'Kilidi aç', ikon: '🔓', k: 'kilitac', ...TEHLIKE },
        { ad: 'Ekranı kapat', ikon: '🌑', k: 'ekrankapat' },
        { ad: 'Uyku', ikon: '😴', k: 'uyku', onay: 'PC uyku moduna geçsin mi?' },
      ] },
    ] },
    { id: 'klavye', ad: 'Klavye', ikon: '⌨️', bolumler: [
      { baslik: 'Yazı gönder', ozel: 'yazi' },
      { baslik: 'Kısayollar', izgara: 'dort', butonlar: [
        ['Enter', 'enter'], ['Esc', 'esc'], ['Tab', 'tab'], ['Sil ⌫', 'backspace'],
        ['Alt+Tab', 'alt+tab'], ['Win', 'win'], ['Masaüstü', 'win+d'], ['Alt+F4', 'alt+f4'],
        ['Kopyala', 'ctrl+c'], ['Yapıştır', 'ctrl+v'], ['Geri al', 'ctrl+z'], ['Tümü', 'ctrl+a'],
        ['Kaydet', 'ctrl+s'], ['F5', 'f5'], ['Görev Y.', 'ctrl+shift+esc'], ['Ara', 'win+s'],
        ['↑', 'up'], ['↓', 'down'], ['←', 'left'], ['→', 'right'],
      ].map(([ad, t]) => ({ ad, k: 'tus', g: t })).concat([{ ad: 'Başka tuş…', k: 'tus', sor: 'Tuş ya da kısayol', ornek: 'ctrl+shift+t' }]) },
      { baslik: 'Fare', butonlar: [
        { ad: 'Yazıya tıkla', ikon: '🖱', k: 'tikla', sor: 'Ekranda tıklanacak yazı', ornek: 'Kaydet' },
        { ad: 'Yazıya sağ tık', ikon: '🖱', k: 'sagtik', sor: 'Ekrandaki yazı', ornek: 'Masaüstü' },
        { ad: 'Yazıya çift tık', ikon: '🖱', k: 'ciftik', sor: 'Ekrandaki yazı', ornek: 'Belgeler' },
        { ad: 'Yukarı kaydır', ikon: '⬆️', k: 'kaydir', g: '5' },
        { ad: 'Aşağı kaydır', ikon: '⬇️', k: 'kaydir', g: '-5' },
        { ad: 'Koordinata git', ikon: '📍', k: 'fare', sor: 'x y', ornek: '960 540' },
        { ad: 'Yakından bak', ikon: '🔍', k: 'yakin', sor: 'x y', ornek: '960 540' },
        { ad: 'Sürükle', ikon: '✋', k: 'surukle', sor: 'x1 y1 x2 y2', ornek: '100 100 400 300' },
      ] },
    ] },
    { id: 'uygulama', ad: 'Uygulama', ikon: '🚀', bolumler: [
      { baslik: 'Aç', butonlar: [
        ['Chrome', '🌐', 'chrome'], ['Not Defteri', '📝', 'not'], ['Hesap Mak.', '🧮', 'hesap'],
        ['Dosyalar', '📁', 'dosyalar'], ['Görev Y.', '📈', 'gorev'], ['Ayarlar', '⚙️', 'ayarlar'],
        ['Komut İstemi', '⬛', 'cmd'], ['VS Code', '💻', 'vscode'],
      ].map(([ad, ikon, g]) => ({ ad, ikon, k: 'ac', g })).concat([
        { ad: 'Başka…', ikon: '➕', k: 'ac', sor: 'Program, kısayol ya da klasör', ornek: 'notepad' },
        { ad: 'Kısayol listesi', ikon: '📋', k: 'kisayollar' },
      ]) },
      { baslik: 'Pencereler', butonlar: [
        { ad: 'Listele', ikon: '🪟', k: 'pencereler' },
        { ad: 'Öne getir', ikon: '🎯', k: 'odak', sor: 'Pencere numarası', tur: 'sayi' },
        { ad: 'Küçült', ikon: '➖', k: 'kucult', sor: 'Pencere numarası', tur: 'sayi' },
        { ad: 'Büyüt', ikon: '⬜', k: 'buyut', sor: 'Pencere numarası', tur: 'sayi' },
        { ad: 'Kapat', ikon: '✖️', k: 'pkapat', sor: 'Pencere numarası', tur: 'sayi' },
      ] },
      { baslik: 'Chrome', butonlar: [
        { ad: 'Adres / arama', ikon: '🔎', k: 'git', sor: 'Adres ya da aranacak şey', ornek: 'youtube.com' },
        { ad: 'Sekmeler', ikon: '🗂', k: 'sekmeler' },
        { ad: 'N. sekme', ikon: '#️⃣', k: 'sekme', sor: 'Sekme numarası (1-9)', tur: 'sayi' },
        { ad: 'Geri', ikon: '⬅️', k: 'geri' }, { ad: 'İleri', ikon: '➡️', k: 'ileri' },
        { ad: 'Yenile', ikon: '🔄', k: 'yenile' },
        { ad: 'Önceki sekme', ikon: '⏪', k: 'sekmeonceki' }, { ad: 'Sonraki sekme', ikon: '⏩', k: 'sekmesonraki' },
        { ad: 'Sekmeyi kapat', ikon: '✖️', k: 'sekmekapat' },
      ] },
    ] },
    { id: 'dosya', ad: 'Dosya', ikon: '📁', bolumler: [
      { baslik: 'Dosyalar', butonlar: [
        { ad: 'Klasöre bak / indir', ikon: '📂', k: 'dosya', sor: 'Yol (boş = ana klasör)', ornek: '~/Desktop', bosOlabilir: true },
        { ad: 'Klasör ağacı', ikon: '🌳', k: 'agac', sor: 'Yol (boş = ana klasör)', bosOlabilir: true },
        { ad: 'Dosya oku', ikon: '📄', k: 'oku', sor: 'Dosya yolu', ornek: '~/Desktop/not.txt' },
        { ad: 'Metin ara', ikon: '🔎', k: 'ara', sor: 'Aranacak kelime' },
      ] },
      { baslik: 'Pano', butonlar: [
        { ad: 'Panoyu oku', ikon: '📋', k: 'pano' },
        { ad: 'Panoya yaz', ikon: '✍️', k: 'panoyaz', sor: 'Metin', tur: 'cok' },
      ] },
      { ipucu: 'Telefondan PC\'ye dosya göndermek için dosyayı doğrudan bot sohbetine at.' },
    ] },
    { id: 'sistem', ad: 'Sistem', ikon: '⚙️', bolumler: [
      { baslik: 'Bilgi', butonlar: [
        { ad: 'Durum', ikon: '📊', k: 'durum' }, { ad: 'İşlemler', ikon: '📈', k: 'islemler' },
        { ad: 'Ağ', ikon: '📶', k: 'ag' },
        { ad: 'Program kapat', ikon: '💀', k: 'oldur', sor: 'Program adı ya da PID', ornek: 'chrome', ...TEHLIKE },
      ] },
      { baslik: 'Güç', butonlar: [
        { ad: 'Kapat', ikon: '⏻', k: 'kapat', ...TEHLIKE, sinif: 'tehlike' },
        { ad: 'Yeniden başlat', ikon: '🔄', k: 'yeniden', ...TEHLIKE, sinif: 'tehlike' },
        { ad: 'İptal et', ikon: '✖️', k: 'iptal' },
        { ad: 'Oturumu kapat', ikon: '🚪', k: 'oturumkapat', ...TEHLIKE, sinif: 'tehlike' },
        { ad: 'Windows kilidi', ikon: '🔒', k: 'tamkilit', onay: 'Windows kilitlensin mi? Bu kilit uzaktan açılamaz.' },
        { ad: 'Uyku', ikon: '😴', k: 'uyku', onay: 'PC uyku moduna geçsin mi?' },
      ] },
      { baslik: 'İsteğe bağlı (config\'de açıksa)', butonlar: [
        { ad: 'Kamera', ikon: '📷', k: 'kamera', ...TEHLIKE },
        { ad: 'PowerShell', ikon: '⌨️', k: 'komut', sor: 'Komut', ...TEHLIKE },
      ] },
    ] },
    { id: 'claude', ad: 'Claude', ikon: '🤖', bolumler: [
      { baslik: 'Yetki ve proje', butonlar: [
        { ad: 'Şifre gir', ikon: '🔑', k: 'yetki', sor: 'Claude/proje şifren', tur: 'sifre' },
        { ad: 'Projeler', ikon: '📁', k: 'proje' },
        { ad: 'Proje seç', ikon: '👉', k: 'proje', sor: 'Proje numarası', tur: 'sayi' },
      ] },
      { baslik: 'Claude', butonlar: [
        { ad: 'İş ver', ikon: '🤖', k: 'claude', sor: 'Claude ne yapsın?', tur: 'cok', sinif: 'vurgu' },
        { ad: 'Devam ettir', ikon: '↪️', k: 'claudedevam', sor: 'Ek istek', tur: 'cok' },
        { ad: 'Durdur', ikon: '🛑', k: 'claudedur' },
        { ad: 'Uygulamayı aç', ikon: '🖥', k: 'claudeac' },
      ] },
      { baslik: 'Kod', butonlar: [
        { ad: 'Dosyayı projeye koy', ikon: '📥', k: 'buraya', sor: 'Alt klasör (boş = proje kökü)', bosOlabilir: true, ...TEHLIKE },
        { ad: 'git pull', ikon: '⬇️', k: 'gitcek' }, { ad: 'git durum', ikon: 'ℹ️', k: 'gitdurum' },
      ] },
    ] },
    { id: 'guvenlik', ad: 'Güvenlik', ikon: '🛡', bolumler: [
      { baslik: 'Oturum', butonlar: [
        { ad: 'Giriş yap', ikon: '🔐', k: 'giris', kod: true, sinif: 'vurgu' },
        { ad: 'Oturumu bitir', ikon: '🚪', k: 'cikis' },
        { ad: 'Bekleyeni iptal', ikon: '✖️', k: 'vazgec' },
      ] },
      { baslik: 'Canlı mod', butonlar: [
        { ad: 'Canlı modu başlat', ikon: '🟢', k: 'canli', sinif: 'vurgu' },
        { ad: 'Canlı modu kapat', ikon: '🔴', k: 'canli', g: 'kapat' },
        { ad: 'Canlı modu kur (bir kez)', ikon: '🧩', k: 'canli', g: 'kur', ...TEHLIKE },
      ] },
      { baslik: 'Bakım', butonlar: [
        { ad: 'Botu yeniden başlat', ikon: '♻️', k: 'botyenile', ...TEHLIKE },
      ] },
      { baslik: 'Acil', butonlar: [
        { ad: 'Kumanda\'yı kapat', ikon: '🎛', k: 'kumanda', g: 'kapat', onay: 'Kumanda ve canlı mod kapatılsın mı? (Bot klasik hâliyle çalışır.)' },
        { ad: 'PANİK', ikon: '🚨', k: 'panik', sinif: 'tehlike', onay: 'PANİK: bot tamamen kilitlenir, sadece PC başından açılır. Emin misin?' },
      ] },
    ] },
  ];

  function butonCiz(b) {
    const kutu = el('button', { type: 'button', sinif: 'btn' + (b.sinif ? ' ' + b.sinif : ''), tikla: () => komut(b) },
      b.ikon ? el('span', { sinif: 'ikon' }, b.ikon) : null, el('span', null, b.ad),
      b.kod ? el('span', { sinif: 'kilit' }, '🔑 kod') : null);
    return kutu;
  }

  function ozelBolum(tur) {
    if (tur === 'numara') {
      const no = el('input', { type: 'number', inputmode: 'numeric', placeholder: 'No', min: '1', max: '999' });
      const gonder = (tus) => {
        const n = parseInt(no.value, 10);
        if (!(n >= 1 && n <= 999)) { bildir('Önce numarayı yaz (Numaralı ekrandaki)'); return; }
        komut({ k: 'tikno', no: n, tus });
      };
      return el('div', null,
        el('div', { sinif: 'satir' }, no,
          el('button', { type: 'button', sinif: 'birincil', tikla: () => gonder('sol') }, 'Tıkla'),
          el('button', { type: 'button', sinif: 'ikincil', tikla: () => gonder('sag') }, 'Sağ'),
          el('button', { type: 'button', sinif: 'ikincil', tikla: () => gonder('cift') }, 'Çift')),
        el('p', { sinif: 'ipucu' }, 'Önce "Numaralı ekran"a bas, sohbetteki resimde gördüğün numarayı yaz.'));
    }
    if (tur === 'yazi') {
      const t = el('textarea', { placeholder: 'PC\'de yazılacak metin (imlecin olduğu yere)' });
      const gonder = (enter) => {
        if (!t.value) { bildir('Önce metni yaz'); return; }
        komut({ k: enter ? 'yazgir' : 'yaz', g: t.value });
      };
      return el('div', null, t,
        el('div', { sinif: 'satir' },
          el('button', { type: 'button', sinif: 'ikincil', tikla: () => gonder(false) }, 'Yaz'),
          el('button', { type: 'button', sinif: 'birincil', tikla: () => gonder(true) }, 'Yaz + Enter')));
    }
    return null;
  }

  let seciliSekme = null;
  function sekmeCiz(id) {
    seciliSekme = id;
    for (const b of $('sekmeler').children) b.classList.toggle('secili', b.dataset.id === id);
    const icerik = $('icerik');
    icerik.replaceChildren();
    if (id === 'canli') { canliCiz(icerik); return; }
    const s = SEKMELER.find((x) => x.id === id);
    if (!CANLI && id === 'ana') icerik.append(el('p', { sinif: 'ipucu' }, 'Güvenli mod: butona basınca uygulama kapanır, sonuç sohbete gelir. Önce Güvenlik > Giriş yap.'));
    for (const b of s.bolumler) {
      if (b.ipucu) { icerik.append(el('p', { sinif: 'ipucu' }, b.ipucu)); continue; }
      const bolum = el('section', { sinif: 'bolum' }, el('h3', null, b.baslik));
      if (b.ozel) bolum.append(ozelBolum(b.ozel));
      else bolum.append(el('div', { sinif: 'izgara' + (b.izgara ? ' ' + b.izgara : '') }, ...b.butonlar.map(butonCiz)));
      icerik.append(bolum);
    }
    icerik.scrollTop = 0;
  }

  function sekmeleriKur() {
    const nav = $('sekmeler');
    const liste = (CANLI ? [{ id: 'canli', ad: 'Canlı', ikon: '🖥' }] : []).concat(SEKMELER);
    for (const s of liste) {
      const b = el('button', { type: 'button', sinif: 'sekme', tikla: () => { titret('soft'); sekmeCiz(s.id); } },
        el('span', { sinif: 'ikon' }, s.ikon), s.ad);
      b.dataset.id = s.id;
      nav.append(b);
    }
  }

  $('panik').addEventListener('click', () => komut({ k: 'panik', onay: 'PANİK: bot tamamen kilitlenir, sadece PC başından açılır. Emin misin?' }));

  // ================================================================== CANLI MOD
  let ekranImg = null, sonUrl = null, fpsSay = 0, fpsEl = null, monitorBoy = { w: 1920, h: 1080 };
  let akisAcik = true, akisMod = 'akici', akisMonitor = 1, monitorSayisi = 1;
  let kalanBitis = 0, bostaSn = 300, sonIslem = Date.now(), dokunMod = (() => { try { return localStorage.getItem('dokunMod') || 'dokun'; } catch (e) { return 'dokun'; } })(), basili = false;
  let gidenKuyruk = Promise.resolve();

  function gonderCanli(nesne) {
    if (!ws || ws.readyState !== 1 || !kanal || !kanal.yukari) return;
    if (dogrulaBitis && GIRDI.has(nesne.t)) return;     // kilitliyken girdi yollanmaz (PC de reddeder)
    if (nesne.t !== 'ack' && nesne.t !== 'nabiz' && nesne.t !== 'teyit') sonIslem = Date.now();
    // sıra korunmalı (sayaç): şifrelemeyi kuyrukla
    gidenKuyruk = gidenKuyruk.then(async () => {
      const p = await kanal.sifrele(nesne);
      if (ws && ws.readyState === 1) ws.send(p);
    }).catch((e) => canliHata('Şifreleme hatası: ' + e.message));
  }

  function canliDurum(metin, buyuk = '⏳') {
    const icerik = $('icerik');
    icerik.replaceChildren(el('div', { sinif: 'baglanti' }, el('div', { sinif: 'buyuk' }, buyuk), el('p', null, metin)));
  }
  let sonHata = '';
  function canliHata(metin) {
    if (sonHata) { metin = sonHata + '\n\n' + metin; sonHata = ''; }
    canliHazir = false;
    try { ws && ws.close(); } catch (e) { /* yok */ }
    ws = null;
    $('mod-rozet').textContent = 'Canlı mod kapandı';
    $('mod-rozet').classList.remove('canli');
    if (seciliSekme === 'canli' || !canliHazir) canliDurum(metin + '\n\nYeniden bağlanmak için sohbette /canli yaz.', '🔴');
  }

  async function canliBaslat() {
    let davet;
    try { davet = PKKripto.davetCoz(kc); } catch (e) { canliDurum('Davet okunamadı. Sohbette /canli yazıp yeni davet iste.', '⚠️'); return; }
    if (davet.e * 1000 < Date.now()) { canliDurum('Davetin süresi dolmuş. Sohbette /canli yaz.', '⌛'); return; }
    kanal = new PKKripto.Kanal(davet);
    canliDurum('PC\'ye şifreli bağlantı kuruluyor…');
    const adres = davet.u.replace(/^https:/, 'wss:') + '/c/' + davet.sidMetin;
    const bitis = Date.now() + 30000;
    while (Date.now() < bitis) {
      try { ws = await wsAc(adres); break; } catch (e) { await new Promise((r) => setTimeout(r, 1500)); }
    }
    if (!ws) { canliDurum('Tünele ulaşılamadı. İnterneti kontrol edip /canli ile tekrar dene.', '⚠️'); return; }
    ws.binaryType = 'arraybuffer';
    let asama = 'h2';
    ws.onclose = () => { if (canliHazir || asama !== 'bitti') canliHata('Bağlantı kapandı.'); };
    // Gelen paketler TEK SIRADA işlenmeli: şifre çözme beklerken bir sonraki paket araya girerse
    // sayaç kontrolü "paket sırası bozuk" sanıp bağlantıyı kapatıyordu.
    let gelenKuyruk = Promise.resolve();
    ws.onmessage = (olay) => { gelenKuyruk = gelenKuyruk.then(() => isle(olay)); };
    const isle = async (olay) => {
      if (asama === 'bitti' && !canliHazir) return;
      try {
        if (asama === 'h2') {
          if (typeof olay.data !== 'string') throw new Error('beklenmeyen yanıt');
          await kanal.h2(olay.data);
          asama = 'kimlik';
          kimlikSor();
          return;
        }
        if (typeof olay.data === 'string') throw new Error('şifresiz mesaj');
        const m = await kanal.coz(olay.data);
        if (m.tur === 2) { kareGoster(m.no, m.jpeg); return; }
        canliMesaj(m.json);
      } catch (e) {
        asama = 'bitti';
        canliHata('Güvenlik hatası: ' + e.message);
      }
    };
    ws.send(await kanal.h1());
  }

  function wsAc(adres) {
    return new Promise((res, rej) => {
      const w = new WebSocket(adres);
      const zaman = setTimeout(() => { try { w.close(); } catch (e) { /* yok */ } rej(new Error('zaman aşımı')); }, 8000);
      w.onopen = () => { clearTimeout(zaman); res(w); };
      w.onerror = () => { clearTimeout(zaman); rej(new Error('bağlanamadı')); };
    });
  }

  async function kimlikSor() {
    canliDurum('Şifreli kanal kuruldu. PC kimliği doğrulandı.', '🔐');
    const s = await altSayfa({ baslik: 'Canlı mod girişi', aciklama: 'Authenticator\'daki YENİ kodu ve PIN\'ini yaz.', alanlar: [{ ad: 'kod', etiket: '6 haneli kod', tur: 'kod' }, { ad: 'pin', etiket: 'PIN', tur: 'pin' }], tamam: 'Bağlan' });
    if (!s) { canliHata('Vazgeçildi.'); return; }
    canliDurum('Kod ve PIN doğrulanıyor…');
    gonderCanli({ t: 'kimlik', initData: (TG && TG.initData) || '', kod: s.kod.trim(), pin: s.pin.trim() });
  }

  // Kilit: 5 dk dolunca ya da 5 dk boşta kalınca bağlantı KOPMAZ. PC görüntüyü bulanık yollar,
  // fare/klavye/komutları reddeder. Kod + PIN girilince kilit kalkar; süre dolarsa kapanır.
  let dogrulaBitis = 0, kilitNeden = '';
  const GIRDI = new Set(['hareket', 'tik', 'bas', 'dokun', 'kaydir', 'yaz', 'tus', 'komut']);
  function kilitGoster() {
    const kutu = ekranImg && ekranImg.parentNode;
    if (!kutu) return;
    kutu.classList.toggle('kilitli', !!dogrulaBitis);
    let k = kutu.querySelector('.kilit-perde');
    if (dogrulaBitis && !k) {
      k = el('div', { sinif: 'kilit-perde' }, el('div', null, '🔒 Ekran kilitli'),
        el('button', { type: 'button', sinif: 'birincil', tikla: (e) => { e.stopPropagation(); dogrulamaSor(); } }, 'Kilidi aç'));
      k.addEventListener('pointerdown', (e) => e.stopPropagation());
      kutu.append(k);
    } else if (!dogrulaBitis && k) k.remove();
  }
  async function dogrulamaSor(sure, ek) {
    if (altCoz) altCoz(false);              // açık form varsa kapat, kilit öne geçsin
    if (sure) dogrulaBitis = Date.now() + sure * 1000;
    if (!dogrulaBitis) return;
    kilitGoster();
    titret('heavy');
    const kalan = () => Math.max(0, Math.round((dogrulaBitis - Date.now()) / 1000));
    const s = await altSayfa({ baslik: '🔒 Ekran kilitlendi', aciklama: (ek ? ek + '\n' : '') + 'Bağlantı açık. Devam etmek için Authenticator\'daki YENİ kodu ve PIN\'ini yaz. ' + Math.ceil(kalan() / 60) + ' dk içinde girilmezse canlı mod kapanır.', alanlar: [{ ad: 'kod', etiket: '6 haneli kod', tur: 'kod' }, { ad: 'pin', etiket: 'PIN', tur: 'pin' }], tamam: 'Kilidi aç' });
    if (!s) return;                          // ekrandaki "Kilidi aç" ile tekrar açılır
    gonderCanli({ t: 'dogrula', kod: s.kod.trim(), pin: s.pin.trim() });
  }

  function canliMesaj(m) {
    if (m.t === 'hazir') {
      canliHazir = true;
      bostaSn = m.bosta || 300;
      kalanBitis = Date.now() + (m.kalan || 1800) * 1000;
      monitorSayisi = m.monitorler || 1;
      $('mod-rozet').textContent = 'Canlı mod';
      $('mod-rozet').classList.add('canli');
      titret('medium');
      sekmeCiz('canli');
      akisGonder();
      setInterval(() => gonderCanli({ t: 'nabiz' }), 25000);
      setInterval(sayacGuncelle, 1000);
    } else if (m.t === 'teyit') {
      // Arka plan teyidi: PC'nin 16 karakterlik sorgusunu bu oturumun anahtarıyla imzala (otomatik)
      if (typeof m.c === 'string' && /^[A-Za-z0-9]{16}$/.test(m.c)) kanal.teyitImza(m.c).then((imza) => gonderCanli({ t: 'teyit', c: m.c, m: imza }));
    } else if (m.t === 'kilit') {
      kilitNeden = m.neden || '';
      dogrulamaSor(m.sure, kilitNeden);
    } else if (m.t === 'dogrula_hata') {
      dogrulamaSor(m.sure, m.metin);
    } else if (m.t === 'dogrulandi') {
      dogrulaBitis = 0;
      sonIslem = Date.now();
      kilitGoster();
      bildir('🔓 Kilit açıldı, devam', 2000);
    } else if (m.t === 'monitor') {
      monitorBoy = { w: m.w, h: m.h };
    } else if (m.t === 'bilgi') {
      bildir(m.metin, 3000);
    } else if (m.t === 'hata') {
      sonHata = m.metin;
      bildir(m.metin, 5000);
    }
  }

  function sayacGuncelle() {
    if (!canliHazir) return;
    const kalan = Math.max(0, Math.round((kalanBitis - Date.now()) / 1000));
    const bos = Math.max(0, bostaSn - Math.round((Date.now() - sonIslem) / 1000));
    const dk = (s) => Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
    const kilitKalan = dogrulaBitis ? Math.max(0, Math.round((dogrulaBitis - Date.now()) / 1000)) : 0;
    $('ust-bilgi').textContent = 'kalan ' + dk(kalan) + (dogrulaBitis ? ' · 🔒 kilit ' + dk(kilitKalan) : (bos < 60 ? ' · boşta kilitlenir ' + bos + ' sn' : ''));
    if (fpsEl) { fpsEl.textContent = fpsSay + ' fps'; fpsSay = 0; }
  }

  function akisGonder() { gonderCanli({ t: 'akis', acik: akisAcik, mod: akisMod, monitor: akisMonitor }); }

  function kareGoster(no, jpeg) {
    const url = URL.createObjectURL(new Blob([jpeg], { type: 'image/jpeg' }));
    const img = ekranImg;
    if (!img) { URL.revokeObjectURL(url); gonderCanli({ t: 'ack', n: no }); return; }
    const yeni = new Image();
    yeni.onload = () => {
      img.src = url;
      if (sonUrl) URL.revokeObjectURL(sonUrl);
      sonUrl = url;
      fpsSay++;
      gonderCanli({ t: 'ack', n: no });
    };
    yeni.onerror = () => { URL.revokeObjectURL(url); gonderCanli({ t: 'ack', n: no }); };
    yeni.src = url;
  }

  function canliCiz(icerik) {
    if (!canliHazir) { canliDurum('Bağlanıyor…'); return; }
    const modSec = el('select', null, ...[['akici', 'Akıcı (15 fps)'], ['dengeli', 'Dengeli (8 fps)'], ['tasarruf', 'Tasarruf (3 fps)']].map(([d, a]) => {
      const o = el('option', { value: d }, a); if (d === akisMod) o.selected = true; return o;
    }));
    modSec.addEventListener('change', () => { akisMod = modSec.value; akisGonder(); });
    const monSec = el('select', null, ...Array.from({ length: monitorSayisi }, (_, i) => {
      const o = el('option', { value: String(i + 1) }, 'Ekran ' + (i + 1)); if (i + 1 === akisMonitor) o.selected = true; return o;
    }));
    monSec.addEventListener('change', () => { akisMonitor = parseInt(monSec.value, 10); akisGonder(); });
    const akisBtn = el('button', { type: 'button', sinif: 'kucuk', tikla: () => { akisAcik = !akisAcik; akisBtn.textContent = akisAcik ? '⏸ Durdur' : '▶️ Başlat'; akisGonder(); } }, akisAcik ? '⏸ Durdur' : '▶️ Başlat');
    const modBtn = el('button', { type: 'button', sinif: 'kucuk', tikla: () => { dokunMod = dokunMod === 'touchpad' ? 'dokun' : 'touchpad'; try { localStorage.setItem('dokunMod', dokunMod); } catch (e) { /* yok */ } bildir(dokunMod === 'dokun' ? 'Dokun-tıkla: dokunduğun yere tıklar' : 'Touchpad: imleç neredeyse oraya tıklar', 2500); modBtn.textContent = dokunMod === 'touchpad' ? '🖐 Touchpad' : '👆 Dokun-tıkla'; } }, dokunMod === 'touchpad' ? '🖐 Touchpad' : '👆 Dokun-tıkla');
    const tamBtn = el('button', { type: 'button', sinif: 'kucuk', tikla: tamEkran }, '⛶');
    const kapatBtn = el('button', { type: 'button', sinif: 'kucuk', tikla: async () => { if (await onayla('Canlı mod kapatılsın mı?')) gonderCanli({ t: 'kapat' }); } }, '⏹ Bitir');

    ekranImg = el('img', { alt: 'PC ekranı' });
    fpsEl = el('span', { sinif: 'fps' }, '');
    const kutu = el('div', { sinif: 'ekran-kutu' }, ekranImg, fpsEl);
    dokunmaKur(kutu);
    setTimeout(kilitGoster, 0);

    const tikBtn = (ad, f) => el('button', { type: 'button', tikla: () => { titret(); f(); } }, ad);
    const basBtn = el('button', { type: 'button', tikla: () => { basili = !basili; basBtn.classList.toggle('basili', basili); gonderCanli({ t: 'bas', tus: 'left', asagi: basili }); } }, '✋ Tut');
    const fare = el('div', { sinif: 'fare-cubuk' },
      tikBtn('Sol', () => gonderCanli({ t: 'tik', tus: 'left', sayi: 1 })),
      tikBtn('Sağ', () => gonderCanli({ t: 'tik', tus: 'right', sayi: 1 })),
      tikBtn('Çift', () => gonderCanli({ t: 'tik', tus: 'left', sayi: 2 })),
      basBtn,
      tikBtn('▲', () => gonderCanli({ t: 'kaydir', d: 3 })),
      tikBtn('▼', () => gonderCanli({ t: 'kaydir', d: -3 })));

    const yazi = el('input', { type: 'text', placeholder: 'Yaz ve gönder…', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' });
    const yaziGonder = (enter) => { if (!yazi.value && !enter) return; gonderCanli({ t: 'yaz', metin: yazi.value, enter }); yazi.value = ''; };
    yazi.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); yaziGonder(true); } });
    const tuslar = el('div', { sinif: 'tus-cubuk' }, ...[['Esc', 'esc'], ['Tab', 'tab'], ['⌫', 'backspace'], ['Alt+Tab', 'alt+tab'], ['Win', 'win'],
      ['Ctrl+C', 'ctrl+c'], ['Ctrl+V', 'ctrl+v'], ['Ctrl+Z', 'ctrl+z'], ['↑', 'up'], ['↓', 'down'], ['←', 'left'], ['→', 'right'], ['F5', 'f5'], ['Alt+F4', 'alt+f4'], ['Win+D', 'win+d']]
      .map(([a, t]) => el('button', { type: 'button', tikla: () => { titret(); gonderCanli({ t: 'tus', ifade: t }); } }, a)));

    icerik.append(
      el('div', { sinif: 'canli-durum' }, modSec, monitorSayisi > 1 ? monSec : null, akisBtn, modBtn, tamBtn, kapatBtn),
      kutu, fare,
      el('div', { sinif: 'satir' }, yazi,
        el('button', { type: 'button', sinif: 'ikincil', tikla: () => yaziGonder(false) }, 'Yaz'),
        el('button', { type: 'button', sinif: 'birincil', tikla: () => yaziGonder(true) }, '⏎')),
      tuslar,
      el('p', { sinif: 'ipucu' }, 'Touchpad: parmağını kaydır = fare, dokun = tıkla, basılı tut = sağ tık, iki parmak = kaydır. Dokun-tıkla: ekranda dokunduğun yere tıklar.'));
  }

  function tamEkran() {
    document.body.classList.toggle('tam-ekran');
    try {
      if (document.body.classList.contains('tam-ekran')) { TG && TG.requestFullscreen && TG.requestFullscreen(); }
      else { TG && TG.exitFullscreen && TG.exitFullscreen(); }
    } catch (e) { /* eski Telegram */ }
  }

  function dokunmaKur(kutu) {
    const parmaklar = new Map();
    let birikmis = { dx: 0, dy: 0 }, kareIstendi = false, uzunZaman = 0, hareketEtti = false, baslangic = 0;
    let ikiParmakY = null, kaydirBirikim = 0, ikiParmakDokunus = false, maxParmak = 0;
    const olcek = () => (monitorBoy.w / Math.max(1, kutu.clientWidth)) * 1.15;
    const gonderHareket = () => {
      kareIstendi = false;
      if (Math.abs(birikmis.dx) < 0.5 && Math.abs(birikmis.dy) < 0.5) return;
      gonderCanli({ t: 'hareket', dx: Math.round(birikmis.dx), dy: Math.round(birikmis.dy) });
      birikmis = { dx: 0, dy: 0 };
    };
    const oran = (e) => {
      const r = ekranImg.getBoundingClientRect();
      return { x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)) };
    };
    kutu.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      kutu.setPointerCapture && kutu.setPointerCapture(e.pointerId);
      parmaklar.set(e.pointerId, { x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY });
      maxParmak = Math.max(maxParmak, parmaklar.size);
      if (parmaklar.size === 1) {
        hareketEtti = false; baslangic = Date.now(); ikiParmakDokunus = false; maxParmak = 1;
        clearTimeout(uzunZaman);
        uzunZaman = setTimeout(() => {
          if (!hareketEtti && parmaklar.size === 1) {
            titret('heavy');
            if (dokunMod === 'dokun') { const o = oran(e); gonderCanli({ t: 'dokun', x: o.x, y: o.y, tus: 'right', sayi: 1 }); }
            else gonderCanli({ t: 'tik', tus: 'right', sayi: 1 });
            hareketEtti = true;
          }
        }, 550);
      } else if (parmaklar.size === 2) {
        clearTimeout(uzunZaman);
        ikiParmakY = [...parmaklar.values()].reduce((a, p) => a + p.y, 0) / 2;
        kaydirBirikim = 0; ikiParmakDokunus = true;
      }
    });
    kutu.addEventListener('pointermove', (e) => {
      const p = parmaklar.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX; p.y = e.clientY;
      if (Math.hypot(p.x - p.x0, p.y - p.y0) > 8) { hareketEtti = true; clearTimeout(uzunZaman); }
      if (parmaklar.size >= 2) {
        const y = [...parmaklar.values()].reduce((a, q) => a + q.y, 0) / parmaklar.size;
        kaydirBirikim += (y - ikiParmakY); ikiParmakY = y;
        if (Math.abs(kaydirBirikim) > 30) ikiParmakDokunus = false;
        while (Math.abs(kaydirBirikim) >= 30) {
          const yon = kaydirBirikim > 0 ? 1 : -1;
          gonderCanli({ t: 'kaydir', d: yon });
          kaydirBirikim -= 30 * yon;
        }
        return;
      }
      if (dokunMod !== 'touchpad') return;
      const k = olcek();
      birikmis.dx += dx * k; birikmis.dy += dy * k;
      if (!kareIstendi) { kareIstendi = true; requestAnimationFrame(gonderHareket); }
    });
    const birak = (e) => {
      if (!parmaklar.has(e.pointerId)) return;
      parmaklar.delete(e.pointerId);
      clearTimeout(uzunZaman);
      if (parmaklar.size > 0) return;
      if (maxParmak >= 2) { if (ikiParmakDokunus) { titret(); gonderCanli({ t: 'tik', tus: 'right', sayi: 1 }); } return; }
      if (!hareketEtti && Date.now() - baslangic < 400) {
        titret();
        if (dokunMod === 'dokun') { const o = oran(e); gonderCanli({ t: 'dokun', x: o.x, y: o.y, tus: 'left', sayi: 1 }); }
        else gonderCanli({ t: 'tik', tus: 'left', sayi: 1 });
      }
      gonderHareket();
    };
    kutu.addEventListener('pointerup', birak);
    kutu.addEventListener('pointercancel', birak);
  }

  // ------------------------------------------------------------ başlat
  if (TG) {
    try {
      TG.ready();
      TG.expand();
      if (TG.disableVerticalSwipes) TG.disableVerticalSwipes();
      if (CANLI && TG.enableClosingConfirmation) TG.enableClosingConfirmation();
    } catch (e) { /* eski sürüm */ }
  }
  sekmeleriKur();
  if (CANLI) {
    $('mod-rozet').textContent = 'Canlı mod (bağlanıyor)';
    sekmeCiz('canli');
    canliBaslat();
  } else {
    sekmeCiz('ana');
  }
})();

/* Kumanda canlı mod uçtan uca şifreleme (PC tarafı: kumanda/canli/kripto.py).
   ECDH P-256 + HKDF-SHA256 + AES-256-GCM. Anahtarlar sadece bellekte, dışarı alınamaz. */
(function (g) {
  'use strict';
  const S = g.crypto.subtle;
  const enc = new TextEncoder();
  const dec = new TextDecoder();
  const SURUM = enc.encode('pckontrol-canli-v1');
  const YUKARI = new Uint8Array([0, 0, 0, 1]);
  const ASAGI = new Uint8Array([0, 0, 0, 2]);

  function b64u(b) {
    let s = '';
    const u = new Uint8Array(b);
    for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  function b64uCoz(s) {
    if (typeof s !== 'string' || !/^[A-Za-z0-9_-]*$/.test(s)) throw new Error('kodlama');
    s = s.replace(/-/g, '+').replace(/_/g, '/');
    while (s.length % 4) s += '=';
    const b = atob(s);
    const u = new Uint8Array(b.length);
    for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
    return u;
  }
  function birlestir() {
    let n = 0;
    for (const a of arguments) n += a.length;
    const o = new Uint8Array(n);
    let i = 0;
    for (const a of arguments) { o.set(a, i); i += a.length; }
    return o;
  }
  function esit(a, b) {
    if (a.length !== b.length) return false;
    let f = 0;
    for (let i = 0; i < a.length; i++) f |= a[i] ^ b[i];
    return f === 0;
  }
  async function hmac(anahtar, veri) {
    const k = await S.importKey('raw', anahtar, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    return new Uint8Array(await S.sign('HMAC', k, veri));
  }
  async function sha256(veri) { return new Uint8Array(await S.digest('SHA-256', veri)); }
  function sayac8(n) {
    const b = new Uint8Array(8);
    new DataView(b.buffer).setBigUint64(0, BigInt(n));
    return b;
  }

  function davetCoz(kc) {
    const d = JSON.parse(dec.decode(b64uCoz(kc)));
    if (d.v !== 1 || typeof d.u !== 'string' || !/^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/.test(d.u))
      throw new Error('davet geçersiz');
    const s = b64uCoz(d.s), k = b64uCoz(d.k), f = b64uCoz(d.f);
    if (s.length !== 16 || k.length !== 32 || f.length !== 32) throw new Error('davet geçersiz');
    return { u: d.u, sidMetin: d.s, s, k, f, e: d.e };
  }

  class Kanal {
    constructor(davet) {
      this.d = davet;
      this.giden = 0;
      this.gelen = 0;
      this.yukari = null;
      this.asagi = null;
    }
    async h1() {
      this.cift = await S.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
      this.pub = new Uint8Array(await S.exportKey('raw', this.cift.publicKey));
      this.nonce = g.crypto.getRandomValues(new Uint8Array(16));
      const mac = await hmac(this.d.k, birlestir(enc.encode('h1'), this.d.s, this.pub, this.nonce));
      return JSON.stringify({ t: 'h1', pub: b64u(this.pub), n: b64u(this.nonce), mac: b64u(mac) });
    }
    async h2(metin) {
      const m = JSON.parse(metin);
      if (m.t !== 'h2') throw new Error('beklenmeyen yanıt');
      const pcPub = b64uCoz(m.pub);
      if (pcPub.length !== 65 || !esit(await sha256(pcPub), this.d.f))
        throw new Error('PC anahtarı davetteki parmak iziyle uyuşmuyor (araya girme girişimi?)');
      const th = await sha256(birlestir(this.d.s, this.pub, pcPub, this.nonce));
      if (!esit(b64uCoz(m.mac), await hmac(this.d.k, birlestir(enc.encode('h2'), th))))
        throw new Error('PC imzası tutmadı');
      const pcAnahtar = await S.importKey('raw', pcPub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
      const ortak = await S.deriveBits({ name: 'ECDH', public: pcAnahtar }, this.cift.privateKey, 256);
      const hk = await S.importKey('raw', ortak, 'HKDF', false, ['deriveBits']);
      const okm = new Uint8Array(await S.deriveBits(
        { name: 'HKDF', hash: 'SHA-256', salt: this.d.k, info: birlestir(SURUM, th) }, hk, 768));
      this.yukari = await S.importKey('raw', okm.slice(0, 32), 'AES-GCM', false, ['encrypt']);
      this.asagi = await S.importKey('raw', okm.slice(32, 64), 'AES-GCM', false, ['decrypt']);
      this.teyit = await S.importKey('raw', okm.slice(64, 96), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
      okm.fill(0);
      this.d.k.fill(0);          // eşleşme anahtarı artık gerekmiyor
      this.cift = null;
    }
    async teyitImza(sorgu) {
      // Arka plan teyidi: PC'nin dakikada bir sorduğu 16 karakteri bu oturumun anahtarıyla imzala
      return b64u(new Uint8Array(await S.sign('HMAC', this.teyit, birlestir(enc.encode('teyit'), this.d.s, enc.encode(sorgu)))));
    }
    async sifrele(nesne) {
      this.giden += 1;
      const sy = sayac8(this.giden);
      const duz = birlestir(new Uint8Array([1]), enc.encode(JSON.stringify(nesne)));
      const ct = new Uint8Array(await S.encrypt(
        { name: 'AES-GCM', iv: birlestir(YUKARI, sy), additionalData: this.d.s, tagLength: 128 }, this.yukari, duz));
      return birlestir(sy, ct);
    }
    async coz(paket) {
      const u = new Uint8Array(paket);
      if (u.length < 25) throw new Error('paket kısa');
      const sy = u.slice(0, 8);
      const n = Number(new DataView(sy.buffer).getBigUint64(0));
      if (n !== this.gelen + 1) throw new Error('paket sırası bozuk');
      const duz = new Uint8Array(await S.decrypt(
        { name: 'AES-GCM', iv: birlestir(ASAGI, sy), additionalData: this.d.s, tagLength: 128 }, this.asagi, u.slice(8)));
      this.gelen = n;
      const tur = duz[0];
      const veri = duz.subarray(1);
      if (tur === 1) return { tur, json: JSON.parse(dec.decode(veri)) };
      if (tur === 2) return { tur, no: new DataView(veri.buffer, veri.byteOffset, 4).getUint32(0), jpeg: veri.subarray(4) };
      throw new Error('bilinmeyen paket türü');
    }
  }

  g.PKKripto = { davetCoz, Kanal, b64u, b64uCoz };
})(typeof window !== 'undefined' ? window : globalThis);

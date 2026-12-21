// Instrumentation créée intégralement en JavaScript : deux vrais cadrans canvas.
// Expose hud, cadrans, formatTemps ; état : hud { vitesse, regime, rapport }.
// À GARDER : seul ce module écrit hud-tour ; préfixes partiels : 1 / 3, J.etat.toursCible ensuite.
const COULEUR_HUD = '#f3bd53'; // PERSONNALISABLE : accent des instruments
const styleHud = document.createElement('style');
styleHud.textContent = `
  #hud-simu{position:fixed;inset:0;pointer-events:none;color:#f6f0dd;text-shadow:0 1px 4px #071723;
    background:linear-gradient(#07172355,transparent 18%);font-family:system-ui,sans-serif}
  #marque-simu{position:absolute;left:24px;top:21px;font-size:11px;letter-spacing:4px}
  #marque-simu strong{display:block;font-size:22px;letter-spacing:1px;margin-bottom:4px}
  #course-infos{position:absolute;right:24px;top:24px;display:flex;gap:24px;text-align:right}
  #course-infos small{display:block;color:#c3ccc7;font-size:9px;letter-spacing:2px;margin-bottom:5px}
  #course-infos b{font-size:20px;font-weight:500;font-variant-numeric:tabular-nums}
  #cadrans-simu{position:absolute;right:14px;bottom:12px;width:350px;height:164px}
  #message-simu{position:absolute;left:50%;top:23%;transform:translateX(-50%);font-size:14px;letter-spacing:3px}
  @media(max-width:650px){#cadrans-simu{width:290px;height:136px}#marque-simu strong{font-size:16px}
    #course-infos{gap:10px}#course-infos b{font-size:15px}}
`;
document.head.appendChild(styleHud);
const hud = document.createElement('div');
hud.id = 'hud-simu';
hud.innerHTML = `<div id="marque-simu"><strong>CLUB / 220</strong>COLS & ASPHALTE</div>
  <div id="course-infos"><div><small>POSITION</small><b id="hud-position">LIBRE</b></div>
  <div><small>TOUR</small><b id="hud-tour">1 / 3</b></div>
  <div><small>CHRONO</small><b id="hud-chrono">0:00.00</b></div>
  <div><small>MEILLEUR</small><b id="hud-meilleur">—</b></div></div>
  <div id="message-simu"></div>`;
const cadrans = document.createElement('canvas');
cadrans.id = 'cadrans-simu'; cadrans.width = 700; cadrans.height = 328;
cadrans.setAttribute('aria-label', 'Vitesse en kilomètres par heure et régime moteur');
hud.appendChild(cadrans); document.body.appendChild(hud);
const dessinHud = cadrans.getContext('2d');
function formatTemps(t) {
  return `${Math.floor(t / 60)}:${(t % 60).toFixed(2).padStart(5, '0')}`;
}
function dessinerCadran(cx, valeur, maximum, libelle, graduations, rouge) {
  const g = dessinHud, cy = 179, rayon = 126, debut = Math.PI * 0.8, amplitude = Math.PI * 1.4;
  g.fillStyle = '#111d24df'; g.beginPath(); g.arc(cx, cy, 148, 0, Math.PI * 2); g.fill();
  g.lineWidth = 2; g.strokeStyle = '#73847f'; g.beginPath(); g.arc(cx, cy, rayon + 10, debut, debut + amplitude); g.stroke();
  for (let i = 0; i <= graduations; i++) {
    const angle = debut + amplitude * i / graduations, grand = i % 2 === 0;
    g.strokeStyle = i / graduations > rouge ? '#f47263' : '#dfdfd0'; g.lineWidth = grand ? 3 : 1;
    g.beginPath(); g.moveTo(cx + Math.cos(angle) * rayon, cy + Math.sin(angle) * rayon);
    g.lineTo(cx + Math.cos(angle) * (rayon - (grand ? 17 : 9)), cy + Math.sin(angle) * (rayon - (grand ? 17 : 9))); g.stroke();
    if (grand) {
      g.fillStyle = '#dbded3'; g.font = '17px system-ui'; g.textAlign = 'center';
      g.fillText(Math.round(i / graduations * maximum), cx + Math.cos(angle) * 91, cy + Math.sin(angle) * 91 + 6);
    }
  }
  const aiguille = debut + amplitude * THREE.MathUtils.clamp(valeur / maximum, 0, 1);
  g.strokeStyle = COULEUR_HUD; g.lineWidth = 5; g.lineCap = 'round';
  g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(aiguille) * 105, cy + Math.sin(aiguille) * 105); g.stroke();
  g.fillStyle = COULEUR_HUD; g.beginPath(); g.arc(cx, cy, 7, 0, Math.PI * 2); g.fill();
  g.fillStyle = '#b9c9c2'; g.font = '14px system-ui'; g.fillText(libelle, cx, cy + 61);
}
chaqueImage(() => {
  dessinHud.clearRect(0, 0, 700, 328);
  dessinerCadran(166, J.etat.regime / 1000, 8, '× 1000 TR/MIN', 16, 0.8);
  dessinerCadran(518, J.etat.vitesse, 240, 'KM/H', 12, 1);
  dessinHud.textAlign = 'center'; dessinHud.fillStyle = '#fff6dc'; dessinHud.font = 'bold 46px system-ui';
  dessinHud.fillText(Math.round(J.etat.vitesse), 518, 280);
  dessinHud.fillStyle = COULEUR_HUD; dessinHud.fillText(J.etat.rapport, 345, 235);
  dessinHud.font = '12px system-ui'; dessinHud.fillText('RAPPORT', 345, 261);
  Object.assign(cadrans.dataset, { vitesse: J.etat.vitesse, regime: J.etat.regime, rapport: J.etat.rapport });
  document.getElementById('hud-tour').textContent = `${Math.min(J.etat.tour || 1,J.etat.toursCible || 3)} / ${J.etat.toursCible || 3}`;
  J.etat.hud = { vitesse: J.etat.vitesse, regime: J.etat.regime, rapport: J.etat.rapport };
}, 80);

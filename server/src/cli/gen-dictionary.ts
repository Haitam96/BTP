// Génère docs/dictionnaire-des-champs.md à partir des métadonnées partagées (source unique de vérité).
import fs from 'node:fs';
import { RESOURCES, ROLES, ACTIONS } from '../../../shared/resources.js';
const TYPES: Record<string, string> = { text: 'texte', textarea: 'texte long', int: 'entier', num: 'nombre', money: 'montant', date: 'date AAAA-MM-JJ', bool: 'oui/non', select: 'liste', ref: 'référence' };
const out: string[] = ['# Dictionnaire des champs', '', '> Généré par `npm run docs:dictionnaire` depuis `shared/resources.ts`. Ne pas modifier à la main.', '',
  'Convention : un champ vide signifie « non renseigné » et n\'est jamais assimilé à zéro. Les champs « workflow » ne se modifient que par une action tracée (validation, approbation…).', ''];
out.push('## Rôles', '', '| Code | Rôle |', '|---|---|', ...Object.entries(ROLES).map(([k, v]) => `| \`${k}\` | ${v} |`), '');
out.push('## Actions contrôlées côté serveur', '', '| Action | Rôles autorisés |', '|---|---|', ...Object.entries(ACTIONS).map(([k, v]) => `| \`${k}\` | ${(v as string[]).join(', ')} |`), '');
for (const r of RESOURCES) {
  out.push(`## ${r.label} — table \`${r.table}\``, '', `Écriture : ${r.write.join(', ')}${r.noDelete ? ' — suppression interdite (historique conservé)' : ''}`, '', '| Champ | Libellé | Type | Obligatoire | Remarques |', '|---|---|---|---|---|');
  for (const f of r.fields) {
    const rem = [f.readonly ? 'workflow' : '', f.ref ? `→ ${f.ref}` : '', f.options ? Object.entries(f.options).map(([k, v]) => `\`${k}\` ${v}`).join(' ; ') : '', f.help ?? ''].filter(Boolean).join(' — ');
    out.push(`| \`${f.name}\` | ${f.label} | ${TYPES[f.type]} | ${f.required ? 'oui' : ''} | ${rem.replace(/\|/g, '/')} |`);
  }
  out.push('');
}
fs.mkdirSync('docs', { recursive: true });
fs.writeFileSync('docs/dictionnaire-des-champs.md', out.join('\n'));
console.log('docs/dictionnaire-des-champs.md généré');

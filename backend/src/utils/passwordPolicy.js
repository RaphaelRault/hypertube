// Password policy: long enough, mixed character classes, and not built on a common word.
// Messages are i18n keys translated by the frontend.

const COMMON = `
password motdepasse azerty qwerty bonjour salut soleil amour chocolat football foot
princesse doudou loulou chouchou marseille paris lyon france toulouse nicolas julien
camille thomas pierre nathalie isabelle sophie marie jean michel daniel coucou bisous
liberte famille maison voiture jardin bateau oiseau poisson chien chat lapin cheval
bonheur lumiere etoile nuage montagne riviere ocean plage hiver printemps automne ete
janvier fevrier mars avril mai juin juillet aout septembre octobre novembre decembre
lundi mardi mercredi jeudi vendredi samedi dimanche musique cinema film movie video
dragon monkey master shadow sunshine princess welcome admin administrator login letmein
iloveyou trustno1 baseball superman batman starwars pokemon naruto hello world secret
abcdef abcdefgh abc azertyuiop qwertyuiop motdepass mdp passe pass word user utilisateur
bienvenue merci ordinateur internet hypertube ecole school etudiant student computer
amoureux tendresse cheri cherie bebe papa maman frere soeur enfant garcon fille homme
femme rouge bleu vert jaune noir blanc orange violet rose argent soleils fleur fleurs
manger boire dormir jouer travail vacances voyage nature animal animaux histoire avenir
espoir victoire champion jesus dieu ange diable tigre lion loup renard ours aigle
summer winter spring autumn flower orange banana apple cherry chicken football soccer
basketball hockey tennis golf michael jordan jennifer jessica ashley charlie freedom
whatever qazwsx zaqxsw passw0rd changeme default guest test testing
`.split(/\s+/).filter(Boolean);

const COMMON_SET = new Set(COMMON);

const strip = (s) => s
	.normalize('NFD')
	.replace(/[̀-ͯ]/g, '')
	.toLowerCase();

/** Returns null when the password is acceptable, an error code otherwise. */
export function checkPassword(password, context = {}) {
	if (typeof password !== 'string' || password.length < 8) return 'password.too_short';
	if (password.length > 128) return 'password.too_long';
	if (!/[a-z]/.test(password)) return 'password.lowercase';
	if (!/[A-Z]/.test(password)) return 'password.uppercase';
	if (!/[0-9]/.test(password)) return 'password.digit';
	if (!/[^A-Za-z0-9]/.test(password)) return 'password.symbol';
	const lower = strip(password);
	const letters = lower.replace(/[^a-z]/g, '');
	// "Bonjour2024!" is still the word "bonjour": refuse dictionary words with decorations.
	if (COMMON_SET.has(lower) || COMMON_SET.has(letters)) return 'password.common';
	for (const w of COMMON) {
		if (w.length >= 5 && letters.length - w.length <= 2 && letters.includes(w)) return 'password.common';
	}
	for (const v of [context.username, context.firstName, context.lastName, (context.email || '').split('@')[0]]) {
		if (v && v.length >= 3 && lower.includes(strip(v))) return 'password.personal';
	}
	return null;
}

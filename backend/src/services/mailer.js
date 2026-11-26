import nodemailer from 'nodemailer';
import { config } from '../config.js';

const transport = nodemailer.createTransport({
	host: config.smtp.host,
	port: config.smtp.port,
	secure: config.smtp.secure,
	auth: config.smtp.user ? { user: config.smtp.user, pass: config.smtp.pass } : undefined,
	tls: { rejectUnauthorized: false },
});

const T = {
	en: {
		subject: 'Reset your Hypertube password',
		hello: 'Hello',
		body: 'Someone (hopefully you) asked to reset your Hypertube password. Click the link below to choose a new one. This link is valid for 1 hour.',
		button: 'Reset my password',
		ignore: 'If you did not ask for it, just ignore this email.',
	},
	fr: {
		subject: 'Réinitialisation de votre mot de passe Hypertube',
		hello: 'Bonjour',
		body: 'Quelqu\'un (vous, espérons-le) a demandé à réinitialiser votre mot de passe Hypertube. Cliquez sur le lien ci-dessous pour en choisir un nouveau. Ce lien est valable 1 heure.',
		button: 'Réinitialiser mon mot de passe',
		ignore: 'Si vous n\'êtes pas à l\'origine de cette demande, ignorez simplement cet email.',
	},
	es: {
		subject: 'Restablece tu contraseña de Hypertube',
		hello: 'Hola',
		body: 'Alguien (esperamos que tú) pidió restablecer tu contraseña de Hypertube. Haz clic en el enlace de abajo para elegir una nueva. Este enlace es válido durante 1 hora.',
		button: 'Restablecer mi contraseña',
		ignore: 'Si no lo pediste, ignora este correo.',
	},
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export async function sendPasswordReset(user, token, origin = config.publicUrl) {
	const t = T[user.language] || T.en;
	const link = `${origin}/reset-password?token=${encodeURIComponent(token)}`;
	await transport.sendMail({
		from: config.smtp.from,
		to: user.email,
		subject: t.subject,
		text: `${t.hello} ${user.first_name},\n\n${t.body}\n\n${link}\n\n${t.ignore}\n`,
		html: `<div style="font-family:sans-serif;max-width:520px">
			<h2 style="color:#e50914">Hypertube</h2>
			<p>${t.hello} ${esc(user.first_name)},</p>
			<p>${t.body}</p>
			<p><a href="${esc(link)}" style="display:inline-block;background:#e50914;color:#fff;padding:10px 18px;border-radius:6px;text-decoration:none">${t.button}</a></p>
			<p style="color:#666;font-size:13px">${t.ignore}</p>
		</div>`,
	});
}

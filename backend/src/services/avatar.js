// Profile pictures: every image is decoded and re-encoded by sharp, so only
// real images (jpeg/png/webp/gif) can be stored, never arbitrary uploaded content.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { config } from '../config.js';
import { badRequest } from '../utils/http.js';
import { safeFetchBuffer } from '../utils/safeFetch.js';

const AVATAR_DIR = () => path.join(config.uploadsDir, 'avatars');
const ALLOWED = ['jpeg', 'png', 'webp', 'gif'];
export const AVATAR_NAME = /^[a-f0-9]{32}\.webp$/;

export async function saveAvatar(buffer) {
	let meta;
	try {
		meta = await sharp(buffer, { limitInputPixels: 50_000_000 }).metadata();
	} catch {
		throw badRequest('avatar.invalid', 'Not a valid image', { avatar: 'avatar.invalid' });
	}
	if (!ALLOWED.includes(meta.format)) {
		throw badRequest('avatar.invalid', 'Unsupported image format', { avatar: 'avatar.invalid' });
	}
	const out = await sharp(buffer, { limitInputPixels: 50_000_000, animated: false })
		.rotate()
		.resize(320, 320, { fit: 'cover' })
		.webp({ quality: 85 })
		.toBuffer();
	await fs.mkdir(AVATAR_DIR(), { recursive: true });
	const name = `${crypto.randomBytes(16).toString('hex')}.webp`;
	await fs.writeFile(path.join(AVATAR_DIR(), name), out);
	return name;
}

export async function saveAvatarFromUrl(url) {
	let buf;
	try {
		buf = await safeFetchBuffer(url, { maxBytes: 5 * 1024 * 1024 });
	} catch {
		throw badRequest('avatar.url_invalid', 'Cannot download this picture', { profile_picture_url: 'avatar.url_invalid' });
	}
	return saveAvatar(buf);
}

export async function deleteAvatar(name) {
	if (!name || !AVATAR_NAME.test(name)) return;
	await fs.unlink(path.join(AVATAR_DIR(), name)).catch(() => {});
}

export function avatarPath(name) {
	if (!AVATAR_NAME.test(name)) return null;
	return path.join(AVATAR_DIR(), name);
}

export const avatarUrl = (name) => (name ? `/media/avatars/${name}` : null);

import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const backend = process.env.BACKEND_URL || 'http://localhost:3000';

export default defineConfig({
	plugins: [react()],
	server: {
		port: 5173,
		proxy: {
			'^/(web|api|media)/.*': backend,
			'^/api$': backend,
		},
	},
	build: {
		outDir: 'dist',
		sourcemap: false,
		// never inline assets as data: URIs (the Content-Security-Policy only allows 'self' for fonts)
		assetsInlineLimit: 0,
	},
});

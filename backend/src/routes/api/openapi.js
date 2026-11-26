import { config } from '../../config.js';

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const json = (schema) => ({ content: { 'application/json': { schema } } });
const err = (description) => ({ description, ...json(ref('Error')) });
const id = { name: 'id', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } };
const secured = [{ bearer: [] }];
const common = { 401: err('Missing or invalid access token'), 404: err('Not found') };

export function openapi() {
	return {
		openapi: '3.0.3',
		info: {
			title: 'Hypertube API',
			version: '1.0.0',
			description: 'RESTful API of Hypertube. Create an API client in your profile page, exchange it for an access token '
				+ '(OAuth2 client credentials) and send it as `Authorization: Bearer <token>`.',
		},
		servers: [{ url: `${config.publicUrl}/api` }],
		components: {
			securitySchemes: {
				bearer: { type: 'http', scheme: 'bearer' },
				oauth2: { type: 'oauth2', flows: { clientCredentials: { tokenUrl: `${config.publicUrl}/api/oauth/token`, scopes: {} } } },
			},
			schemas: {
				Error: { type: 'object', properties: { error: { type: 'string' }, message: { type: 'string' }, fields: { type: 'object' } } },
				Token: { type: 'object', properties: { access_token: { type: 'string' }, token_type: { type: 'string', example: 'Bearer' }, expires_in: { type: 'integer' } } },
				UserSummary: { type: 'object', properties: { id: { type: 'integer' }, username: { type: 'string' } } },
				User: {
					type: 'object',
					properties: {
						id: { type: 'integer' }, username: { type: 'string' }, first_name: { type: 'string' }, last_name: { type: 'string' },
						profile_picture_url: { type: 'string', nullable: true }, email: { type: 'string', description: 'only for the owner' },
						language: { type: 'string', description: 'only for the owner' },
					},
				},
				UserPatch: {
					type: 'object',
					properties: {
						username: { type: 'string' }, email: { type: 'string' }, password: { type: 'string' },
						profile_picture_url: { type: 'string', nullable: true }, first_name: { type: 'string' }, last_name: { type: 'string' },
						language: { type: 'string', enum: config.languages },
					},
				},
				MovieSummary: { type: 'object', properties: { id: { type: 'integer' }, name: { type: 'string' }, year: { type: 'integer' }, rating: { type: 'number' } } },
				Movie: {
					type: 'object',
					properties: {
						id: { type: 'integer' }, name: { type: 'string' }, imdb_rating: { type: 'number', nullable: true },
						production_year: { type: 'integer', nullable: true }, length: { type: 'integer', nullable: true, description: 'minutes' },
						available_subtitles: { type: 'array', items: { type: 'string' } }, comments_count: { type: 'integer' },
						summary: { type: 'string' }, genres: { type: 'array', items: { type: 'string' } },
						directors: { type: 'array', items: { type: 'string' } }, producers: { type: 'array', items: { type: 'string' } },
						cast: { type: 'array', items: { type: 'string' } }, cover_url: { type: 'string' },
					},
				},
				Comment: {
					type: 'object',
					properties: {
						id: { type: 'integer' }, comment: { type: 'string' }, username: { type: 'string' },
						date: { type: 'string', format: 'date-time' }, movie_id: { type: 'integer' },
					},
				},
			},
		},
		paths: {
			'/oauth/token': {
				post: {
					summary: 'Exchange client credentials for an access token',
					requestBody: json({
						type: 'object',
						required: ['client_id', 'client_secret'],
						properties: { grant_type: { type: 'string', enum: ['client_credentials'] }, client_id: { type: 'string' }, client_secret: { type: 'string' } },
					}),
					responses: { 200: { description: 'Token', ...json(ref('Token')) }, 400: err('Invalid request'), 401: err('Invalid client') },
				},
			},
			'/users': {
				get: { summary: 'List users', security: secured, responses: { 200: { description: 'Users', ...json({ type: 'array', items: ref('UserSummary') }) }, 401: common[401] } },
			},
			'/users/{id}': {
				parameters: [id],
				get: { summary: 'Get a user (email only for the owner)', security: secured, responses: { 200: { description: 'User', ...json(ref('User')) }, ...common } },
				patch: {
					summary: 'Update your own profile',
					security: secured,
					requestBody: json(ref('UserPatch')),
					responses: { 200: { description: 'Updated', ...json(ref('User')) }, 403: err('Not your profile'), 409: err('Username/email taken'), 422: err('Validation error'), ...common },
				},
			},
			'/movies': {
				get: { summary: 'Top movies of the front page (public)', responses: { 200: { description: 'Movies', ...json({ type: 'array', items: ref('MovieSummary') }) } } },
				post: {
					summary: 'Add a movie from a magnet link',
					security: secured,
					requestBody: json({ type: 'object', required: ['magnet'], properties: { magnet: { type: 'string' }, title: { type: 'string' } } }),
					responses: { 201: { description: 'Created', ...json(ref('MovieSummary')) }, 422: err('Validation error'), 401: common[401] },
				},
			},
			'/movies/{id}': {
				parameters: [id],
				get: { summary: 'Movie details (public)', responses: { 200: { description: 'Movie', ...json(ref('Movie')) }, 404: common[404] } },
				delete: { summary: 'Delete a movie you added', security: secured, responses: { 204: { description: 'Deleted' }, 403: err('Not yours'), ...common } },
			},
			'/movies/{id}/comments': {
				parameters: [id],
				get: { summary: 'Comments of a movie', security: secured, responses: { 200: { description: 'Comments', ...json({ type: 'array', items: ref('Comment') }) }, ...common } },
				post: {
					summary: 'Comment a movie',
					security: secured,
					requestBody: json({ type: 'object', required: ['comment'], properties: { comment: { type: 'string', maxLength: 1000 } } }),
					responses: { 201: { description: 'Created', ...json(ref('Comment')) }, 422: err('Validation error'), ...common },
				},
			},
			'/comments': {
				get: {
					summary: 'Latest comments',
					security: secured,
					parameters: [{ name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 20 } }],
					responses: { 200: { description: 'Comments', ...json({ type: 'array', items: ref('Comment') }) }, 401: common[401] },
				},
				post: {
					summary: 'Post a comment',
					security: secured,
					requestBody: json({ type: 'object', required: ['comment', 'movie_id'], properties: { comment: { type: 'string' }, movie_id: { type: 'integer' } } }),
					responses: { 201: { description: 'Created', ...json(ref('Comment')) }, 422: err('Validation error'), ...common },
				},
			},
			'/comments/{id}': {
				parameters: [id],
				get: { summary: 'Get a comment', security: secured, responses: { 200: { description: 'Comment', ...json(ref('Comment')) }, ...common } },
				patch: {
					summary: 'Edit your comment',
					security: secured,
					requestBody: json({ type: 'object', required: ['comment'], properties: { comment: { type: 'string' }, username: { type: 'string' } } }),
					responses: { 200: { description: 'Updated', ...json(ref('Comment')) }, 403: err('Not your comment'), 422: err('Validation error'), ...common },
				},
				delete: { summary: 'Delete your comment', security: secured, responses: { 204: { description: 'Deleted' }, 403: err('Not your comment'), ...common } },
			},
		},
	};
}

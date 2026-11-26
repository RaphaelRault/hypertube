// "Hypertube Awards": every member elects one film per category, like the César ceremony.
import { Router } from 'express';
import { z } from 'zod';
import { query } from '../../db.js';
import { ok, validate, notFound } from '../../utils/http.js';
import { getMovie } from '../../services/movies.js';
import { posterUrl } from '../../services/catalog.js';

export const CATEGORIES = ['best_film', 'best_horror', 'best_comedy', 'best_scifi', 'best_classic', 'best_poster', 'guilty_pleasure'];

const router = Router();

const movieOut = (m) => ({ id: m.movie_id, title: m.title, year: m.year, poster: posterUrl(m), rating: m.rating === null ? null : Number(m.rating) });

/** Full ceremony: winner and nominees of every category, plus the user's own picks. */
router.get('/awards', async (req, res) => {
	const { rows } = await query(
		`SELECT v.category, v.movie_id, m.title, m.year, m.poster, m.rating,
			count(*)::int AS votes,
			array_agg(u.username ORDER BY v.created_at) AS voters,
			min(v.created_at) AS first_vote
		 FROM award_votes v
		 JOIN movies m ON m.id = v.movie_id
		 JOIN users u ON u.id = v.user_id
		 GROUP BY v.category, v.movie_id, m.title, m.year, m.poster, m.rating
		 ORDER BY v.category, votes DESC, first_vote ASC`,
	);
	const { rows: mine } = await query('SELECT category, movie_id FROM award_votes WHERE user_id = $1', [req.user.id]);
	const { rows: [{ n: members }] } = await query('SELECT count(DISTINCT user_id)::int AS n FROM award_votes');
	const myVotes = Object.fromEntries(mine.map((r) => [r.category, r.movie_id]));
	const categories = CATEGORIES.map((key) => {
		const nominees = rows.filter((r) => r.category === key).map((r) => ({
			movie: movieOut(r),
			votes: r.votes,
			voters: r.voters.slice(0, 6),
		}));
		return {
			key,
			totalVotes: nominees.reduce((a, n) => a + n.votes, 0),
			nominees,
			myVote: myVotes[key] || null,
		};
	});
	ok(res, { categories, members });
});

/** Votes of the current user for one movie (movie page). */
router.get('/movies/:id/awards', async (req, res) => {
	const { rows } = await query('SELECT category FROM award_votes WHERE user_id = $1 AND movie_id = $2', [req.user.id, Number(req.params.id) || 0]);
	ok(res, { categories: CATEGORIES, voted: rows.map((r) => r.category) });
});

router.put('/awards/:category', async (req, res) => {
	const { category } = validate(z.object({ category: z.enum(CATEGORIES) }), req.params);
	const { movieId } = validate(z.object({ movieId: z.coerce.number().int().positive() }), req.body);
	const movie = await getMovie(movieId);
	if (!movie) throw notFound('movie.not_found', 'Movie not found');
	await query(
		`INSERT INTO award_votes (user_id, category, movie_id) VALUES ($1, $2, $3)
		 ON CONFLICT (user_id, category) DO UPDATE SET movie_id = EXCLUDED.movie_id, created_at = now()`,
		[req.user.id, category, movie.id],
	);
	ok(res);
});

router.delete('/awards/:category', async (req, res) => {
	const { category } = validate(z.object({ category: z.enum(CATEGORIES) }), req.params);
	await query('DELETE FROM award_votes WHERE user_id = $1 AND category = $2', [req.user.id, category]);
	ok(res);
});

export default router;

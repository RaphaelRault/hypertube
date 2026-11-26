const COLORS = ['#e50914', '#f5a623', '#2bb673', '#3a86ff', '#8338ec', '#ff006e', '#00b4d8'];

export default function Avatar({ user, size = 40 }) {
	const style = { width: size, height: size, fontSize: Math.round(size * 0.4) };
	if (user?.avatarUrl) {
		return <img className="avatar" src={user.avatarUrl} alt={user.username} width={size} height={size} style={style} />;
	}
	const initials = `${user?.firstName?.[0] || ''}${user?.lastName?.[0] || ''}`.toUpperCase() || user?.username?.[0]?.toUpperCase() || '?';
	const color = COLORS[(user?.id || 0) % COLORS.length];
	return (
		<span className="avatar avatar--initials" style={{ ...style, background: color }} aria-label={user?.username}>
			{initials}
		</span>
	);
}

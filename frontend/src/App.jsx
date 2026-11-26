import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useAuth } from './auth.jsx';
import { Sidebar, Topbar, GuestHeader, useEngine } from './components/Shell.jsx';
import Footer from './components/Footer.jsx';
import Spinner from './components/Spinner.jsx';
import Home from './pages/Home.jsx';
import Login from './pages/Login.jsx';
import Register from './pages/Register.jsx';
import ForgotPassword from './pages/ForgotPassword.jsx';
import ResetPassword from './pages/ResetPassword.jsx';
import Discover from './pages/Discover.jsx';
import Search from './pages/Search.jsx';
import Downloads from './pages/Downloads.jsx';
import Awards from './pages/Awards.jsx';
import Movie from './pages/Movie.jsx';
import Profile from './pages/Profile.jsx';
import UserProfile from './pages/UserProfile.jsx';
import Members from './pages/Members.jsx';
import ApiDocs from './pages/ApiDocs.jsx';
import NotFound from './pages/NotFound.jsx';

function Private({ children }) {
	const { user, loading } = useAuth();
	const location = useLocation();
	if (loading) return <Spinner page />;
	if (!user) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
	return children;
}

function GuestOnly({ children }) {
	const { user, loading } = useAuth();
	if (loading) return <Spinner page />;
	if (user) return <Navigate to="/library" replace />;
	return children;
}

function ScrollTop() {
	const { pathname } = useLocation();
	useEffect(() => {
		window.scrollTo(0, 0);
	}, [pathname]);
	return null;
}

function AppRoutes() {
	return (
		<Routes>
			<Route path="/" element={<GuestOnly><Home /></GuestOnly>} />
			<Route path="/login" element={<GuestOnly><Login /></GuestOnly>} />
			<Route path="/register" element={<GuestOnly><Register /></GuestOnly>} />
			<Route path="/forgot-password" element={<GuestOnly><ForgotPassword /></GuestOnly>} />
			<Route path="/reset-password" element={<ResetPassword />} />
			<Route path="/library" element={<Private><Discover /></Private>} />
			<Route path="/search" element={<Private><Search /></Private>} />
			<Route path="/downloads" element={<Private><Downloads /></Private>} />
			<Route path="/awards" element={<Private><Awards /></Private>} />
			<Route path="/movies/:id" element={<Private><Movie /></Private>} />
			<Route path="/profile" element={<Private><Profile /></Private>} />
			<Route path="/users" element={<Private><Members /></Private>} />
			<Route path="/users/:id" element={<Private><UserProfile /></Private>} />
			<Route path="/api-docs" element={<ApiDocs />} />
			<Route path="*" element={<NotFound />} />
		</Routes>
	);
}

export default function App() {
	const { user } = useAuth();
	const location = useLocation();
	const [menu, setMenu] = useState(false);
	const engine = useEngine(!!user);

	useEffect(() => setMenu(false), [location.pathname]);

	if (!user) {
		return (
			<div className="guest">
				<ScrollTop />
				<GuestHeader />
				<main className="main"><AppRoutes /></main>
				<Footer />
			</div>
		);
	}
	return (
		<div className="shell">
			<ScrollTop />
			<Sidebar open={menu} onClose={() => setMenu(false)} engine={engine} />
			<div className="shell__body">
				<Topbar onMenu={() => setMenu(true)} engine={engine} />
				<main className="main"><AppRoutes /></main>
				<Footer />
			</div>
		</div>
	);
}

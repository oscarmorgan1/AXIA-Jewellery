import { lazy, useEffect } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth';
import Layout from './components/Layout';
import Logo from './components/Logo';
import Login from './pages/Login';
import SignInCode from './pages/SignInCode';

// Each page loads when it's first opened, so the portal starts faster.
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Products = lazy(() => import('./pages/Products'));
const ProductEdit = lazy(() => import('./pages/ProductEdit'));
const Margins = lazy(() => import('./pages/Margins'));
const Orders = lazy(() => import('./pages/Orders'));
const OrderDetail = lazy(() => import('./pages/OrderDetail'));
const NewOrder = lazy(() => import('./pages/NewOrder'));
const Promos = lazy(() => import('./pages/Promos'));
const Promotions = lazy(() => import('./pages/Promotions'));
const Giveaways = lazy(() => import('./pages/Giveaways'));
const Settings = lazy(() => import('./pages/Settings'));
const Collections = lazy(() => import('./pages/Collections'));
const Customers = lazy(() => import('./pages/Customers'));
const CustomerDetail = lazy(() => import('./pages/CustomerDetail'));
const InboxPage = lazy(() => import('./pages/Inbox'));
const Website = lazy(() => import('./pages/Website'));
const Pieces = lazy(() => import('./pages/Pieces'));
const Suppliers = lazy(() => import('./pages/Suppliers'));
const Reviews = lazy(() => import('./pages/Reviews'));
const Returns = lazy(() => import('./pages/Returns'));
const ReturnDetail = lazy(() => import('./pages/ReturnDetail'));
const Marketing = lazy(() => import('./pages/Marketing'));
const Campaign = lazy(() => import('./pages/Campaign'));
const Migration = lazy(() => import('./pages/Migration')); // temporary: the product merge (remove once run)

/**
 * Signed in, but not an admin: a customer. Checks once more for a freshly granted
 * admin claim, then sends them to their account at /portal (same sign-in).
 */
function ToPortal() {
  const { refresh } = useAuth();
  useEffect(() => {
    let cancelled = false; // a fresh token that turns out to be an admin re-renders the app instead
    const go = () => { if (!cancelled) location.replace('/portal/'); };
    const fallback = setTimeout(go, 2000);
    refresh().catch(() => {}).finally(() => setTimeout(go, 300));
    return () => { cancelled = true; clearTimeout(fallback); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="loading-screen"><Logo height={34} className="logo--loading" /></div>;
}

export default function App() {
  const { user, isAdmin, verified, loading } = useAuth();
  if (loading) return <div className="loading-screen"><Logo height={34} className="logo--loading" /></div>;
  if (!user) return <Login />;
  if (!isAdmin) return <ToPortal />;
  if (!verified) return <SignInCode />;
  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Dashboard />} />
        <Route path="products" element={<Products />} />
        <Route path="products/new" element={<ProductEdit />} />
        <Route path="products/:id" element={<ProductEdit />} />
        <Route path="reviews" element={<Reviews />} />
        <Route path="collections" element={<Collections />} />
        <Route path="pieces" element={<Pieces />} />
        <Route path="suppliers" element={<Suppliers />} />
        <Route path="customers" element={<Customers />} />
        <Route path="customers/:id" element={<CustomerDetail />} />
        <Route path="inbox" element={<InboxPage />} />
        <Route path="margins" element={<Margins />} />
        <Route path="orders" element={<Orders />} />
        <Route path="orders/new" element={<NewOrder />} />
        <Route path="orders/:id" element={<OrderDetail />} />
        <Route path="returns" element={<Returns />} />
        <Route path="returns/:id" element={<ReturnDetail />} />
        <Route path="promos" element={<Promos />} />
        <Route path="promotions" element={<Promotions />} />
        <Route path="giveaways" element={<Giveaways />} />
        <Route path="marketing" element={<Marketing />} />
        <Route path="marketing/:id" element={<Campaign />} />
        <Route path="website" element={<Website />} />
        <Route path="settings" element={<Settings />} />
        <Route path="migration" element={<Migration />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

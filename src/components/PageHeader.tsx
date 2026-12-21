// The header block shown at the top of every page. All markup and behaviour
// live in PageHeaderView.tsx (props-only, also shipped in the design system
// library); this wrapper only wires in the app's auth state (useAuth()) and
// router (useNavigate()), so every page can just render <PageHeader /> with
// no wiring.
import { useNavigate } from "react-router-dom";
import { useAuth } from "../contexts/AuthContext";
import { PageHeaderView, type PageHeaderProps } from "./PageHeaderView";

// The page-supplied field types keep their old import path (pages import them from here).
export type {
  PageHeaderAfdelingNavigateField,
  PageHeaderFilterField,
  PageHeaderKundeNavigateField,
  PageHeaderNavigateField,
  PageHeaderProps,
} from "./PageHeaderView";

/** Standard page header, wired to the app: see PageHeaderView for what it shows and what each prop does. */
export function PageHeader(props: PageHeaderProps = {}) {
  const auth = useAuth();
  const navigate = useNavigate();
  return (
    <PageHeaderView
      {...props}
      auth={auth}
      // useNavigate()'s overloads take either a delta (number) or a path + options.
      onNavigate={(to, options) => (typeof to === "number" ? navigate(to) : navigate(to, options))}
    />
  );
}

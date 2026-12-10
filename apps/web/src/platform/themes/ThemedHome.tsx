import { Link } from "react-router-dom";
import { ArrowUpRight } from "lucide-react";
import agencyOsMark from "../../assets/agency-os-mark.svg";
import { LegalNotice } from "../../agency/LegalNotice";
import { useAuth } from "../../Auth";
import { usePlatformTheme } from "../theme";
import { lookStyle, useThemeStylesheet } from "./look";
import { actionTarget } from "./resolve";
import { ThemePicker } from "./ThemePicker";
import type { HomeSection, PlatformThemeInfo, SectionsHome, ThemeAction } from "./types";
import "../../fonts.css";
import "./themed-home.css";

// The home page of a theme with the `sections` layout: the platform's bar and footer around the
// theme's sections. The theme supplies words, colours, type and images; the platform draws them.

function Actions({ actions, signedIn }: { actions?: ThemeAction[]; signedIn: boolean }) {
  const links = (actions ?? []).flatMap((action, index) => {
    const to = actionTarget(action.to, signedIn);
    if (!to) return [];
    // Signed in, "start" opens the hall, whatever the theme calls signing up.
    const label = signedIn && action.to === "start" ? "进入模块大厅" : action.label;
    return [
      <Link
        key={index}
        to={to}
        className={`theme-action ${action.style === "secondary" ? "is-secondary" : "is-primary"}`}
      >
        {label}
        <ArrowUpRight size={16} aria-hidden="true" />
      </Link>,
    ];
  });
  return links.length ? <div className="theme-actions">{links}</div> : null;
}

function Section({
  section,
  signedIn,
  first,
}: {
  section: HomeSection;
  signedIn: boolean;
  first: boolean;
}) {
  const Heading = first ? "h1" : "h2";
  switch (section.type) {
    case "hero":
      return (
        <section className={`theme-section theme-hero${section.image ? " has-image" : ""}`}>
          <div className="theme-hero-copy">
            {section.kicker && <p className="theme-kicker">{section.kicker}</p>}
            <Heading className="theme-hero-title">{section.title}</Heading>
            {section.subtitle && <p className="theme-hero-subtitle">{section.subtitle}</p>}
            {section.body && <p className="theme-hero-body">{section.body}</p>}
            <Actions actions={section.actions} signedIn={signedIn} />
          </div>
          {section.image && (
            <div className="theme-hero-image">
              <img src={section.image} alt="" />
            </div>
          )}
        </section>
      );
    case "features":
      return (
        <section className="theme-section theme-features">
          {section.title && <Heading className="theme-section-title">{section.title}</Heading>}
          {section.intro && <p className="theme-section-intro">{section.intro}</p>}
          <ul className="theme-feature-list">
            {section.items.map((item, index) => (
              <li className="theme-feature" key={index}>
                {item.icon && <img className="theme-feature-icon" src={item.icon} alt="" />}
                <h3>{item.title}</h3>
                <p>{item.text}</p>
              </li>
            ))}
          </ul>
        </section>
      );
    case "quote":
      return (
        <figure className="theme-section theme-quote">
          <blockquote>{section.text}</blockquote>
          {section.source && <figcaption>{section.source}</figcaption>}
        </figure>
      );
    case "text":
      return (
        <section className="theme-section theme-text">
          {section.title && <Heading className="theme-section-title">{section.title}</Heading>}
          {section.paragraphs.map((paragraph, index) => (
            <p key={index}>{paragraph}</p>
          ))}
        </section>
      );
    case "callout":
      return (
        <section className="theme-section theme-callout">
          <Heading className="theme-section-title">{section.title}</Heading>
          {section.text && <p>{section.text}</p>}
          <Actions actions={section.actions} signedIn={signedIn} />
        </section>
      );
    default:
      return null;
  }
}

export default function ThemedHome({ theme }: { theme: PlatformThemeInfo }) {
  const home = theme.home as SectionsHome;
  const { user, loading } = useAuth();
  const { isDark } = usePlatformTheme();
  useThemeStylesheet(theme);
  const signedIn = !!user;
  return (
    <div
      className="theme-home"
      data-theme={theme.id}
      data-scheme={isDark ? "dark" : "light"}
      style={lookStyle(home, isDark)}
    >
      <header className="theme-home-bar">
        <Link to="/" className="theme-home-brand">
          <img src={agencyOsMark} width={34} height={30} alt="" aria-hidden="true" />
          <span>
            <b>AgencyOS</b>
            {home.brand && <small>{home.brand}</small>}
          </span>
        </Link>
        <nav className="theme-home-nav" aria-label="首页导航">
          <Link to="/about">关于平台</Link>
          {!loading &&
            (signedIn ? (
              <Link to="/workspace">模块大厅</Link>
            ) : (
              <>
                <Link to="/login">登录</Link>
                <Link to="/register">注册</Link>
              </>
            ))}
          <ThemePicker />
        </nav>
      </header>
      <main className="theme-home-main">
        {home.sections.map((section, index) => (
          <Section key={index} section={section} signedIn={signedIn} first={index === 0} />
        ))}
      </main>
      <footer className="theme-home-footer">
        <div className="theme-home-footer-row">
          <span>AgencyOS · 非官方同人跑团平台</span>
          <span className="theme-home-footer-links">
            <Link to="/about">关于平台</Link>
            {!signedIn && <Link to="/login/gm">管理员登录</Link>}
            <ThemePicker placement="above" />
          </span>
        </div>
        {!theme.bundled && (
          <p className="theme-home-credit">
            当前首页主题「{theme.name}」{theme.author ? `，${theme.author} 制作` : ""}
          </p>
        )}
        <LegalNotice />
      </footer>
    </div>
  );
}

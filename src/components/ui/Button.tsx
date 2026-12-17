"use client";
import { forwardRef } from "react";
import { Link } from "@/lib/artist";
import { Icon } from "./icons";

/**
 * The one button. `primary` (accent) is the view's single main action, top right of the page header; `secondary` (soft)
 * is everything else; `quiet` (text only) is for low-stakes actions in rows; `danger` lives inside menus and confirm
 * steps only. `md` is 44px, `sm` (32px) is for dense tables only. Pass `href` to make it a link that looks the same.
 */
export type ButtonVariant = "primary" | "secondary" | "quiet" | "danger";
export type ButtonSize = "md" | "sm";

const VARIANT: Record<ButtonVariant, string> = { primary: "acc", secondary: "ghost", quiet: "quiet", danger: "danger" };
export const buttonClass = (variant: ButtonVariant = "secondary", size: ButtonSize = "md", extra?: string) =>
  ["btn", VARIANT[variant], size === "sm" ? "sm" : "", extra ?? ""].filter(Boolean).join(" ");

type Common = { variant?: ButtonVariant; size?: ButtonSize; icon?: React.ReactNode; testid?: string };

export const Button = forwardRef<HTMLButtonElement, Common & React.ButtonHTMLAttributes<HTMLButtonElement>>(function Button(
  { variant, size, icon, testid, className, children, type = "button", ...rest }, ref,
) {
  return <button ref={ref} type={type} className={buttonClass(variant, size, className)} data-testid={testid} {...rest}>{icon}{children}</button>;
});

/** A link styled as a button (artist-relative href). */
export function ButtonLink({ href, variant, size, icon, testid, className, children, ...rest }: Common & { href: string } & Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href">) {
  return <Link href={href} className={buttonClass(variant, size, className)} data-testid={testid} {...rest}>{icon}{children}</Link>;
}

/** A 44px square button with only an icon. `label` is required: it is the button's accessible name and its tooltip. */
export const IconButton = forwardRef<HTMLButtonElement, { label: string; testid?: string; children: React.ReactNode } & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "children">>(function IconButton(
  { label, testid, className, children, type = "button", ...rest }, ref,
) {
  return <button ref={ref} type={type} className={`icon-btn${className ? ` ${className}` : ""}`} aria-label={label} title={label} data-testid={testid} {...rest}>{children}</button>;
});

/** The plus that goes before "New …". */
export const PlusIcon = () => <Icon name="plus" size={18} />;
/** The ⋯ of a More menu. */
export const MoreIcon = () => <Icon name="more" size={20} weight={3} />;

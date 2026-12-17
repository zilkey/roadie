"use client";
import { forwardRef } from "react";

/**
 * The kit's form controls. Every text box, dropdown and text area in Roadie is one of these (ESLint bans a raw <input>, <select> or
 * <textarea> outside src/components/ui), so one size lives in one place (globals.css: --ctl-h tall, 15px text, tight padding) and no page
 * can make a control big again.
 *  - NativeSelect: a dropdown as wide as its longest option (20rem at most). `fill` for the whole row. For a typed list of choices use Select (ui/core).
 *  - TextInput: short text (30rem at most); dates, times and numbers are as wide as they need. `fill` for the whole row.
 *  - TextArea: a text area is the whole row, and `rows` says how tall.
 * Checkboxes, radios, file pickers and hidden inputs are not text controls and stay raw <input>s.
 * To make a control wider than the default say so with `fill` or a width class (w-80); never set a height, padding or font size on one.
 */
const join = (...c: (string | false | undefined)[]) => c.filter(Boolean).join(" ");

export const NativeSelect = forwardRef<HTMLSelectElement, React.SelectHTMLAttributes<HTMLSelectElement> & { fill?: boolean; /** No kit look: for a control restyled to sit inside another (a chat box, a borderless title). */ bare?: boolean }>(function NativeSelect({ className, fill, bare, ...rest }, ref) {
  return <select ref={ref} className={join(!bare && "select", !bare && fill && "fill", className)} {...rest} />;
});

export const TextInput = forwardRef<HTMLInputElement, Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> & { /** Narrower than the default: s = 10rem, m = 24rem. */ measure?: "s" | "m"; bare?: boolean; type?: "text" | "search" | "email" | "tel" | "url" | "password" | "number" | "date" | "time" | "datetime-local" | "month"; fill?: boolean }>(function TextInput({ className, fill, measure, bare, ...rest }, ref) {
  return <input ref={ref} className={join(!bare && "input", !bare && fill && "fill", className)} data-size={measure} {...rest} />;
});

export const TextArea = forwardRef<HTMLTextAreaElement, React.TextareaHTMLAttributes<HTMLTextAreaElement> & { bare?: boolean }>(function TextArea({ className, bare, ...rest }, ref) {
  return <textarea ref={ref} className={join(!bare && "input", className)} {...rest} />;
});

import type { ComponentPropsWithRef, ReactNode } from "react";
import styles from "../BuilderToolbar.module.css";

type Props = ComponentPropsWithRef<"button"> & {
  icon: ReactNode;
  children: string;
  variant?: "save" | "draw" | "stop" | "add" | "manage";
};

export default function BuilderButton({ icon, children, variant, ...props }: Props) {
  return (
    <button
      type="button"
      className={styles.action}
      data-variant={variant}
      aria-label={children}
      title={children}
      {...props}
    >
      {icon}
      <span>{children}</span>
    </button>
  );
}

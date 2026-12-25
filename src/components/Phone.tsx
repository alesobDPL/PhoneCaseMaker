import { cn } from "@/lib/utils";
import { useTranslations } from "next-intl";
import Image from "next/image";
import { HTMLAttributes } from "react";

interface PhoneProps extends HTMLAttributes<HTMLDivElement>{
    imgSrc: string
    dark?: boolean
    /** Marks the main image of the page: only this one is preloaded. */
    priority?: boolean
    /** Repeated gallery phones carry no information of their own. */
    decorative?: boolean
}

// The phone frame is 896x1831; the widest place it is shown is about 320px wide.
const TEMPLATE_WIDTH = 896
const TEMPLATE_HEIGHT = 1831
const PHONE_SIZES = "320px"

const Phone = ({imgSrc, className, dark = false, priority = false, decorative = false, ...props}: PhoneProps) => {
    const t = useTranslations('common.phone');

    return(
        <div
            className={cn(
                'relative pointer-events-none z-50 overflow-hidden',
                className
            )}
            {...props}>
            <Image
                src={
                    dark
                    ? "/phone-template-dark-edges.png"
                    : "/phone-template-white-edges.png"
                }
                width={TEMPLATE_WIDTH}
                height={TEMPLATE_HEIGHT}
                sizes={PHONE_SIZES}
                priority={priority}
                className="pointer-events-none z-50 select-none"
                alt={decorative ? "" : t('templateAlt')}
                />

            <div className="absolute -z-10 inset-0">
                <Image
                    fill
                    sizes={PHONE_SIZES}
                    className="object-cover"
                    src={imgSrc}
                    alt={decorative ? "" : t('overlayAlt')}
                />
            </div>
        </div>
    )
}

export default Phone;

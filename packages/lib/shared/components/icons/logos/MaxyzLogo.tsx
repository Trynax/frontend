import { useId } from 'react'

export function MaxyzLogo({ height = 18 }: { height?: number }) {
  const gradientId = useId()
  const width = Math.round((height * 928) / 177)

  return (
    <svg
      aria-hidden="true"
      fill="none"
      height={height}
      viewBox="0 0 928 177"
      width={width}
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        clipRule="evenodd"
        d="M57.1602 12.8663L25.9026 25.9873H150.929L119.706 13.0156L88.4081 0L57.1602 12.8663Z"
        fill="#FFE81E"
        fillRule="evenodd"
      />
      <path
        clipRule="evenodd"
        d="M62.5767 114.459L88.4795 176.999L106.817 132.763L62.5767 114.459Z"
        fill="#CBA2FA"
        fillRule="evenodd"
      />
      <path
        clipRule="evenodd"
        d="M25.9026 25.9873L44.2397 70.0961L150.929 25.9873H25.9026Z"
        fill="#D7FF25"
        fillRule="evenodd"
      />
      <path
        clipRule="evenodd"
        d="M12.9571 57.1381L0 88.5278L44.24 70.0961L25.9028 25.9873L12.9571 57.1381Z"
        fill="#34E8BB"
        fillRule="evenodd"
      />
      <path
        clipRule="evenodd"
        d="M0 88.5283L62.5772 114.46L44.24 70.0967L0 88.5283Z"
        fill="#70D6FF"
        fillRule="evenodd"
      />
      <path
        clipRule="evenodd"
        d="M0 88.5273L13.0249 119.791L25.9535 151.054L57.2577 164.061L88.48 176.999L62.5772 114.459L0 88.5273Z"
        fill="#A8FDE8"
        fillRule="evenodd"
      />
      <path
        clipRule="evenodd"
        d="M150.929 150.814L163.91 119.739L177 88.4348L164.099 57.152L150.929 25.9873V150.814Z"
        fill="#FF6912"
        fillRule="evenodd"
      />
      <path
        clipRule="evenodd"
        d="M106.817 132.764L150.929 150.814V25.9873L106.817 132.764Z"
        fill="#FB9CE5"
        fillRule="evenodd"
      />
      <path
        clipRule="evenodd"
        d="M88.48 177L119.723 164.029L150.929 150.814L106.817 132.764L88.48 177Z"
        fill="#A95AF8"
        fillRule="evenodd"
      />
      <path
        clipRule="evenodd"
        d="M106.817 132.764L88.608 88.4012L44.2397 70.0967L62.5769 114.46L106.817 132.764Z"
        fill="#2E85FF"
        fillRule="evenodd"
      />
      <path
        clipRule="evenodd"
        d="M88.6082 88.4006L106.817 132.764L150.929 25.9873L88.6082 88.4006Z"
        fill={`url(#${gradientId})`}
        fillRule="evenodd"
      />
      <path
        clipRule="evenodd"
        d="M88.608 88.4007L44.2397 70.0961L150.929 25.9873L88.608 88.4007Z"
        fill="#FFFFFF"
        fillRule="evenodd"
      />
      <path
        d="M536.848 155.772L472.366 14.7725L407.708 155.772H436.661C452.567 118.759 453.621 116.41 472.011 73.7907H472.721C492.045 119.053 490.837 116.086 507.891 155.772H536.848ZM401.265 155.772H372.841L343 81.1475H342.29L307.476 162.228L273.017 81.1475H272.307L242.285 155.772H213.864L273.727 14.7725L307.121 95.8572H307.831L341.58 14.7725L401.265 155.772ZM881.496 45.2674V45.6259L807.955 155.772H918.972V131.375L853.785 131.554V131.2L927.148 21.0499H816.127V45.4467L881.496 45.2674ZM738.085 72.536H737.375L706.47 21.2292H676.625L725.117 99.2668V155.772H750.343V99.2668L798.303 21.2292H768.462L738.085 72.536ZM661.184 21.2292H630.988L602.745 66.7924H602.035L573.61 21.2292H543.415L586.401 88.5005L543.415 155.772H573.61L602.035 110.388H602.745L630.988 155.772H661.184L618.198 88.5005L661.184 21.2292Z"
        fill="currentColor"
      />
      <defs>
        <linearGradient
          gradientUnits="userSpaceOnUse"
          id={gradientId}
          x1="88.6082"
          x2="125.541"
          y1="51.0764"
          y2="88.3505"
        >
          <stop stopColor="#096FFF" />
          <stop offset="1" stopColor="#FFFFFF" />
        </linearGradient>
      </defs>
    </svg>
  )
}

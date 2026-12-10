import styles from "./styles.module.scss";

export function NotFoundPage() {
  return <main className={styles.page}>
    <svg className={styles.eden} viewBox="0 0 300 300" role="img" aria-label="Eden looks puzzled, scratching her head while searching through a magnifying glass">
      <defs><linearGradient id="lost-eden-fleece" x1="1" y1="1" x2="0" y2="0"><stop offset="30%" stopColor="#3daa4b"/><stop offset="80%" stopColor="#70c17b"/></linearGradient></defs>
      <text className={styles.question} x="155" y="55" textAnchor="middle" fill="#db813c" fontSize="48" fontWeight="700">?</text>
      <g className={styles.body}>
        <path d="M105 232v24q0 13 15 10l7-29m50-5v24q0 13 15 10l7-29" fill="#db813c"/>
        <path d="M76 134C49 113 65 82 92 85C92 57 125 54 140 73C161 52 192 65 193 88C225 81 244 111 226 132C253 153 241 183 222 187C235 217 208 240 183 230C164 254 130 248 119 232C87 247 62 223 72 200C43 188 48 150 76 134Z" fill="url(#lost-eden-fleece)"/>
        <path d="M102 117Q62 106 72 139Q82 158 106 132M197 118Q235 105 226 139Q215 156 193 134" fill="#eaf6ec"/>
        <path d="M111 108Q147 132 185 108Q213 177 178 194Q144 211 115 185Q96 163 111 108" fill="#eaf6ec"/>
        <ellipse cx="130" cy="151" rx="12" ry="16" fill="#fdfdfd"/><ellipse cx="170" cy="153" rx="13" ry="16" fill="#fdfdfd"/>
        <g fill="#1d4f26"><ellipse cx="135" cy="154" rx="5" ry="7"/><ellipse cx="176" cy="155" rx="5" ry="7"/></g>
        <path d="m119 128 17-4m25 4q13-8 24 2m-37 44 6 2m-13 12q7-5 14 0" stroke="#1d4f26" strokeWidth="4" strokeLinecap="round" fill="none"/>
        <path className={styles.scratch} d="M88 184Q53 154 87 107" stroke="#db813c" strokeWidth="18" strokeLinecap="round" fill="none"/>
        <g className={styles.glass}><path d="m206 187 26 38" stroke="#1d4f26" strokeWidth="11" strokeLinecap="round"/><circle cx="191" cy="166" r="29" fill="#eaf6ec" fillOpacity=".25" stroke="#1d4f26" strokeWidth="6"/><path d="M177 151q7-8 15-7" stroke="#fdfdfd" strokeWidth="4" strokeLinecap="round" fill="none"/><path d="m216 213 10 12" stroke="#db813c" strokeWidth="18" strokeLinecap="round"/></g>
      </g>
    </svg>
    <p className={styles.code}>404</p><h1>This page has wandered off.</h1><p>Eden’s still looking. Let’s head back home.</p><a href="/">Back to home</a>
  </main>;
}

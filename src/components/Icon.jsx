const paths = {
  lock: 'M7 10V7a5 5 0 0 1 10 0v3M5 10h14v12H5V10Zm7 5v3',
  library: 'M3 6h7l2 2h9v13H3V6Zm4 0V3h10v5',
  plus: 'M12 5v14M5 12h14',
  rename: 'm15 4 5 5M4 20l5-1L21 7l-5-5L4 14v6Z',
  download: 'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
  upload: 'M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4',
  history: 'M3 11a9 9 0 1 1 2.6 7.4M3 4v7h7m2-4v5l3 2',
  page: 'M6 3h9l4 4v14H6V3Zm9 0v5h4M9 12h7m-7 4h7',
  print: 'M7 8V3h10v5M7 17H3V9h18v8h-4M7 14h10v7H7v-7Zm10-3h1',
  pages: 'M5 2h14v8H5V2Zm0 12h14v8H5v-8Z',
  continuous: 'M5 2h14v20H5V2Zm4 5h6m-6 5h6m-6 5h6',
}

export default function Icon({ name, className = '' }) {
  return <svg className={`option-icon ${className}`} viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false"><path d={paths[name]} /></svg>
}

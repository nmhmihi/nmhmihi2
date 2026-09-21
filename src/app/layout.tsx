import type { Metadata } from 'next';
import './globals.css';
import { Toaster } from '@/components/ui/toaster';

export const metadata: Metadata = {
  title: 'Currency Clarity',
  description: 'Ứng dụng quản lý giao dịch tiền tệ Đài tệ (TWD) và Việt Nam Đồng (VND).',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="vi" suppressHydrationWarning>
       <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function() {
                try {
                  var win = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : self);
                  if (!win) return;
                  var _fetch = win.fetch ? win.fetch.bind(win) : null;
                  var getFetch = function() { return _fetch; };
                  var setFetch = function(val) { _fetch = val; };

                  if (typeof Window !== 'undefined' && Window.prototype) {
                    try {
                      Object.defineProperty(Window.prototype, 'fetch', {
                        get: getFetch,
                        set: setFetch,
                        configurable: true,
                        enumerable: true
                      });
                    } catch (e1) {}
                  }

                  try {
                    Object.defineProperty(win, 'fetch', {
                      get: getFetch,
                      set: setFetch,
                      configurable: true,
                      enumerable: true
                    });
                  } catch (e2) {}

                  if (typeof globalThis !== 'undefined' && globalThis !== win) {
                    try {
                      Object.defineProperty(globalThis, 'fetch', {
                        get: getFetch,
                        set: setFetch,
                        configurable: true,
                        enumerable: true
                      });
                    } catch (e3) {}
                  }
                } catch (e) {}
              })();
            `,
          }}
        />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link
          rel="preconnect"
          href="https://fonts.gstatic.com"
          crossOrigin="anonymous"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap"
          rel="stylesheet"
        />
        <link
          href="https://fonts.googleapis.com/css2?family=PT+Sans:wght@400;700&display=swap"
          rel="stylesheet"
        />
      </head>
      <body className="font-body antialiased" suppressHydrationWarning>
        {children}
        <Toaster />
      </body>
    </html>
  );
}

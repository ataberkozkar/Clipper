'use client';

import { useState } from 'react';
import Image from 'next/image';

export default function Home() {
  const [isLoading, setIsLoading] = useState(false);

  async function handleKickLogin() {
    try {
      setIsLoading(true);
      
      // Kick OAuth başlat
      const response = await fetch('/api/auth/kick/start');
      const data = await response.json();
      
      if (data.url) {
        window.location.href = data.url;
      } else {
        console.error('Kick OAuth URL alınamadı:', data);
      }
    } catch (error) {
      console.error('Kick OAuth hatası:', error);
      alert('Giriş yapılırken bir hata oluştu. Lütfen daha sonra tekrar deneyin.');
    } finally {
      setIsLoading(false);
    }
  }

  return (
    <main style={styles.container}>
      <div style={styles.content}>
        <h1 style={styles.title}>Clipper</h1>
        <p style={styles.subtitle}>Kick Video Clip Tool for Streamers</p>
        
        <div style={styles.card}>
          <h2 style={styles.cardTitle}>Hoş Geldiniz!</h2>
          <p style={styles.cardText}>
            Kick'ten giriş yapın ve otomatik video klink özelliğini kullanın.
          </p>
          
          <button
            onClick={handleKickLogin}
            disabled={isLoading}
            style={{
              ...styles.button,
              backgroundColor: isLoading ? '#ccc' : '#23a5f7',
              cursor: isLoading ? 'not-allowed' : 'pointer',
            }}
          >
            <span style={styles.buttonText}>
              {isLoading ? 'Giriş yapılıyor...' : 'Kick ile Giriş Yap'}
            </span>
          </button>
          
          {!isLoading && (
            <p style={styles.hint} className="mt-4 text-sm text-gray-500">
              ⚠️ İlk kez giriş yapıyorsanız, bu butona tıklayarak Kick hesap bağlayın.
            </p>
          )}
        </div>

        <div style={styles.info}>
          <h3 style={styles.infoTitle}>Nasıl Çalışır?</h3>
          <ul style={styles.list}>
            <li>Kick OAuth ile hesap bağlayın</li>
            <li>Chat komutuyla `!clip` kullanarak klip oluşturun</li>
            <li>Otomatik 90 saniye ön ve sonrası klipleştirin</li>
          </ul>
        </div>

        <div style={styles.footer}>
          <p>Made with ❤️ for Kick streamers</p>
        </div>
      </div>
    </main>
  );
}

const styles = {
  container: {
    fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif',
    minHeight: '100vh',
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: '#f5f5f5',
  },
  content: {
    maxWidth: '800px',
    margin: '0 auto',
    padding: '2rem',
    flex: 1,
  },
  title: {
    fontSize: '2.5rem',
    marginBottom: '0.5rem',
    color: '#1a1a1a',
    textAlign: 'center',
  },
  subtitle: {
    fontSize: '1.2rem',
    color: '#666',
    textAlign: 'center',
    marginBottom: '2rem',
  },
  card: {
    backgroundColor: '#fff',
    borderRadius: '12px',
    padding: '2rem',
    boxShadow: '0 2px 8px rgba(0,0,0,0.1)',
    textAlign: 'center',
  },
  cardTitle: {
    fontSize: '1.5rem',
    marginBottom: '1rem',
    color: '#333',
  },
  cardText: {
    fontSize: '1rem',
    color: '#666',
    marginBottom: '2rem',
    lineHeight: '1.6',
  },
  button: {
    padding: '1rem 2rem',
    fontSize: '1.1rem',
    fontWeight: 'bold',
    borderRadius: '8px',
    border: 'none',
    color: '#fff',
    transition: 'all 0.3s ease',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: {
    fontSize: '1rem',
  },
  hint: {
    marginTop: '1rem',
    color: '#888',
  },
  info: {
    backgroundColor: '#e8f4fd',
    borderRadius: '8px',
    padding: '1.5rem',
    marginTop: '2rem',
  },
  infoTitle: {
    fontSize: '1.2rem',
    marginBottom: '1rem',
    color: '#1a5276',
  },
  list: {
    margin: 0,
    paddingLeft: '1.5rem',
    lineHeight: '1.8',
  },
  footer: {
    marginTop: 'auto',
    padding: '1rem',
    textAlign: 'center',
    color: '#888',
    fontSize: '0.9rem',
  },
};

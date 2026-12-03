// OAuth Flow Test Scripti
const http = require('http');

async function step1Start() {
  console.log('\n📍 STEP 1: /api/auth/kick/start çağrılıyor...');
  
  return new Promise((resolve, reject) => {
    const options = {
      hostname: 'localhost',
      port: 3000,
      path: '/api/auth/kick/start',
      method: 'GET'
    };

    const req = http.request(options, (res) => {
      console.log(`\n📊 Response Status: ${res.statusCode}`);
      let data = '';
      
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          console.log('✅ Start endpoint yanıtı:', JSON.stringify(json, null, 2));
          
          if (json.url) {
            console.log('\n🎯 Kick OAuth URL alınıyor...');
            console.log('Bu URL\'ye tarayıcınızdan gidin:');
            console.log(json.url);
            
            // State ve code_verifier'ı URL'den çıkartalım (sadece debug için)
            const params = new URLSearchParams(new URL(json.url).search);
            console.log('\n🔑 Saklanan parametreler:');
            console.log('  - state:', params.get('state'));
            console.log('  - code_challenge:', params.get('code_challenge'));
            
            resolve({ url: json.url });
          } else {
            reject(new Error('URL bulunamadı'));</resolve>
          }
        } catch (e) {
          reject(e);
        }
      });
    });

    req.on('error', reject);
    req.end();
  });
}

module.exports = { step1Start };

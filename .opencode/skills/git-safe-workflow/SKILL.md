---
name: Git Safe Workflow
description: Web geliştirme görevlerinde güvenli dosya değişiklikleri, Git kullanımı, diff incelemesi ve teslim öncesi kontrol için kullan.
---

# Güvenli Geliştirme ve Git İş Akışı

Kod değişikliklerini kontrollü ve geri alınabilir şekilde yap. Kullanıcıyla Türkçe iletişim kur.

## Değişiklik öncesi
- `git status` ve ilgili diff'i incele; kullanıcının mevcut değişikliklerini asla ezme.
- Projenin Git kullanıp kullanmadığını kontrol et.
- Kullanıcıya ait, commit edilmemiş değişiklikleri görev kapsamı dışında bırak.
- İstenen işi küçük ve mantıklı adımlara böl.

## Güvenlik sınırları
- Kullanıcı açıkça istemedikçe `git reset --hard`, `git clean -fd`, zorla checkout, toplu silme veya geçmişi yeniden yazma komutları çalıştırma.
- Kullanıcı onayı olmadan commit, push, deploy, release veya production verisi üzerinde işlem yapma.
- Büyük dosya taşıma/yeniden adlandırma ve bağımlılık güncellemelerinin etkisini önceden değerlendir.
- .env, private key, sertifika, token ve credential dosyalarını çıktıya veya commit'e dahil etme.

## Değişiklik sonrası
- `git diff --check` ve `git diff` ile değişiklikleri incele.
- İlgili test, lint, typecheck ve build kontrollerini çalıştır.
- İstenmeyen dosya değişikliklerini geri alma; önce kullanıcıya danış.
- Sonuçta değişen dosyaları, doğrulama sonuçlarını ve kalan riskleri özetle.

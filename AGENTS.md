# ECLABS Launch

## ECLABS imza standardı

- Şirket: ECLABS · GitHub hesabı: `emirclskn-dev` · Web: https://eclabs.tr
- Bize ait yeni kaynak dosyaların başına dilin yorum biçimiyle `ECLABS — emirclskn` imzasını ekle. `"use client"` / `"use server"` gibi yönergeler imzadan önce gelir.
- Üçüncü taraf koda, üretilen dosyalara, migration'lara, lisans bildirimlerine ve başka geliştiricilerin dosyalarına imza ekleme.
- Kullanıcı adına oluşturulan commitlerde Git author ve committer adı `eclabs-emirclskn`, e-posta hesabın GitHub noreply adresidir. Commit öncesi `git var GIT_AUTHOR_IDENT` ve `git var GIT_COMMITTER_IDENT` ile doğrula.
- Commitlerde SSH imzası zorunludur. `--no-gpg-sign` kullanma; imzalama başarısızsa commit atma, kullanıcıya bildir.
- Commitlere Claude, Codex veya başka bir yapay zekâ aracı için `Co-Authored-By` ya da "Generated with" satırı ekleme. Gerçek geliştiricilerin ortak yazar satırlarını koru.
- Başka geliştiricilerin kimliğini değiştirme, geçmişi yeniden yazma. Onay olmadan commit, push veya deploy yapma.

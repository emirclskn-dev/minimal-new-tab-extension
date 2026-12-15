# ECLABS Launch

## ECLABS ortak kuralları

- Onay, CI, yayın, yerel çalıştırma ve imza kuralları genel ajan dosyandaki ECLABS çekirdeğindedir (kaynak `ECLABS/shared/kurallar/CEKIRDEK.md`); bu dosya onu gevşetemez. Genel dosyanda çekirdek yoksa kritik işleme başlamadan geliştiriciye bildir.
- Commit yalnız oturumu yürüten geliştiricinin kendi kimliği ve SSH imzasıyla atılır; yapay zekâ ortak yazar satırı eklenmez. Force push, imzasız commit ve onaysız production migration yapılmaz.

# Czółko

Każdy gra na swoim telefonie lub komputerze. Jedna osoba tworzy pokój i podaje pozostałym kod lub wysyła zaproszenie. Dołączcie, zanim gospodarz uruchomi rundę.

## Gra obok siebie

- **Live** pokazuje nicki i hasła znajomych. Twoje hasło pozostaje ukryte. Zadaj pytanie, odgadnij hasło albo spasuj.
- **Czółko** uruchamia się u wszystkich w pokoju. Każdy po odliczaniu trzyma swój telefon przy czole, ekranem do pozostałych. Po odpowiedzi wybiera **Tak** lub **Nie** na swoim telefonie. Kolejne hasło pojawia się po trzech sekundach. Gospodarz kończy grę i wyświetla wyniki.
- Trafienie daje punkt. Domyślnie pas lub **Nie** odejmuje punkt. Gospodarz może zmienić to w zakładce Host.

## Discord

Wklej skopiowane zaproszenie na czacie i wejdźcie na wspólny kanał głosowy. Gra działa w przeglądarce. Kamera jest opcjonalna. Udostępnienie całego ekranu może zdradzić innym ich hasła.

## Własne hasła

Wpisujcie je w lobby po przecinku lub w zakładce Hasła. Domyślnie włączona jest paczka **Szkolny vibe** z 15 przykładami. Można ją odznaczyć przed utworzeniem pokoju. Przy grze wyłącznie własnymi hasłami niech każda osoba doda kilka słów. Standardowo gracz nie losuje haseł swojego autorstwa.

## GitHub Pages

1. Wgraj do repozytorium zawartość tego folderu. Plik index.html i katalog public powinny być obok siebie w katalogu głównym. Zachowaj strukturę podkatalogów.
2. W ustawieniach repozytorium w sekcji Pages wybierz publikację z gałęzi zawierającej te pliki, np. main, i katalogu / (root).
3. Po publikacji otwórz adres HTTPS strony. Używajcie wszyscy tego samego adresu i aktualnej wersji gry.

Gra może być serwowana bez budowania projektu. Wymaga internetu do połączenia kilku urządzeń. Podstawowa komunikacja korzysta z publicznych serwerów MQTT. Nie wpisuj prywatnych danych ani poufnych haseł. Tryb lokalny awaryjny działa tylko między kartami jednej przeglądarki. Kamera używa WebRTC i zależy od uprawnień przeglądarki oraz sieci.

## Rozwój

Główny plik gry to index.html. Grafika, skrypty i fonty znajdują się w public. Licencje bibliotek i fontów znajdują się w public/vendor.

Do testów użyj Node.js 24. Polecenie node --test czolko.test.ts działa bez instalowania zależności. Opcjonalnie wykonaj npm ci, a następnie npm run dev lub npm run build. Foldery dist i node_modules są generowane lokalnie i pomijane przez Git.

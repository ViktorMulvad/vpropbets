<?php
// Opsætning af siden. Skriv mellem anførselstegnene, og gem filen som config.php.
// Er der et ' i en adgangskode, så skriv \' i stedet.
return [
    // Databasen. Du finder de fire oplysninger hos dit webhotel under MySQL.
    'db_host' => '',
    'db_name' => '',
    'db_user' => '',
    'db_password' => '',

    // Koden, du skal skrive, når du opretter dig som admin første gang. Mindst 8 tegn.
    'setup_code' => '',

    // Kan være tomme. Sidens adresse kommer med i beskeder på Telegram, fx 'https://www.eksempel.dk'.
    'site_url' => '',
    'telegram_bot_token' => '',
    'telegram_chat_id' => '',

    // Låst ude som admin? Skriv din email her, åbn /set-password?token=DIN_SETUP_CODE på siden,
    // vælg en ny adgangskode, og gør feltet tomt igen.
    'reset_admin' => '',
];

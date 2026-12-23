<?php
// What a new site starts with. The admin changes it under Settings.
declare(strict_types=1);

const DEFAULT_SETTINGS = [
    'siteName' => 'vpropbets',
    'tagline' => "Betting picks for our stakers. Sign in to see today's feed and your tracked bets.",
    'contact' => '',
    'timeZone' => 'Europe/Copenhagen',
    'recommendedEv' => 15,
    'signup' => 'approval', // approval | closed
    'telegramLink' => '',
    'tools' => [],
    'faq' => [
        ['q' => 'When are the picks published?', 'a' => 'Usually once a day. The feed shows the exact time after the word Updated. A pick leaves the feed when its match kicks off.'],
        ['q' => 'What is the difference between Published picks and All markets?', 'a' => 'Published picks are the bets we stake ourselves and settle in the Spread. All markets lists other prices with an edge. They are there if you want them, but we do not stake them and they do not count in our record.'],
        ['q' => 'What is a unit?', 'a' => 'Your own standard stake. Keep it to 1% of your betting bankroll or less. A pick at 1.25u means 1.25 times that amount.'],
        ['q' => 'What are model odds and min odds?', 'a' => 'Model odds are what we think the fair price is. Min odds is the lowest price worth taking. If your bookmaker offers less than that, skip the bet or stake less.'],
        ['q' => 'What is EV?', 'a' => 'How far the price sits above the model odds, in percent. A bigger gap is a better bet. You can set your own minimum under Account.'],
        ['q' => 'What does tracking do?', 'a' => 'It saves the bet to My bets with the bookmaker, odds, line and stake you actually got. When we settle the pick, your bet is settled too. You can also set a result yourself, and yours is the one that counts.'],
        ['q' => 'My bookmaker is not listed. What do I do?', 'a' => 'Take the bet at your own bookmaker if the price is at or above min odds. When you track it, choose Other bookmaker and type the name.'],
        ['q' => 'Why did a bet disappear?', 'a' => 'Bets leave the feed at kickoff. Now and then a pick is corrected or removed before that. Anything you tracked stays on My bets.'],
    ],
];

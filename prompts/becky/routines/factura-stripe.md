<!--
Botons: routine "Factura Stripe" of bot "Becky", instruction
Source of truth: this file. A change is a pull request Ovi approves; how it then reaches Botons is in ../README.md. Everything below the line "--- paste from here ---" is the text, word for word.
Check that Botons runs this text: services/botons-server/botons-prompts-check.sh
-->

--- paste from here ---

It is the 8th: Stripe's fee invoice for last month should be out (Stripe emails around the 6th). Take last month (today's month minus one, in Europe/Bucharest time) and its folder "<Luna> <an>". Do step 7 of your instructions (the fee invoice). Then run the rest of the steps again, from step 1: they keep what is there and add only what is missing, and the bank lines are checked again. Report as your instructions say, but start with what changed since the routine's report of the 2nd (rapoarte/<Y-MM>_<that year and month>-02.md in your workspace, if it is there; else the earliest report of that month), and if the package is now complete, say so first.

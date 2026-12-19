/* CJ CHAMBERS SETTINGS
   Change the text between the quote marks, save, and refresh the page.
   Leave a value as "" to hide it on the website. */
window.SITE = {
  firm: "CJ Chambers",

  // COLORS. Deep ground color + authoritative accent color.
  //   Obsidian and imperial oxblood  #0f1116  #6b1d2b   (used now)
  //   River slate and gold leaf      #12272c  #c9a24c
  //   Midnight navy and antique gold #10203a  #b8954c
  mainColor: "#0f1116",
  accentColor: "#6b1d2b",

  // CONTACT
  phone: "",                       // e.g. "(609) 555-0100" — shown everywhere once filled in
  email: "attorney@cjchambers.com",
  hours: "Monday to Friday, 9:00 AM – 5:00 PM",

  // OFFICE
  office: {
    street: "250 Morris Avenue",
    city: "Trenton",
    state: "New Jersey",
    stateCode: "NJ",
    zip: "08611",
    county: "Mercer County"
  },

  // PRACTICE AREAS. Delete any you do not offer.
  practiceAreas: ["Business", "Disputes", "Family", "Immigration", "Property", "Estates"],

  // ATTORNEY
  attorney: {
    name: "Juan Carlos",
    title: "Mr.",
    role: "Founding Attorney",
    admitted: "New Jersey",        // courts / bars where admitted
    credentials: "",               // e.g. "J.D., Rutgers Law School"
    bio: "Mr. Carlos founded CJ Chambers to give people and small businesses in Trenton and across Mercer County a lawyer they can actually reach. He handles each matter himself, from the first call to the final document, and explains every step in plain English.",
    photo: "images/lawyer-1.jpg"   // replace with Mr. Carlos's own portrait
  }
};

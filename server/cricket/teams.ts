export type Team = {
  name: string;
  /** Eleven players in batting order. The last five bowl. */
  players: readonly string[];
};

// Invented teams and players, so no made-up stats are pinned on real people.
const TEAMS: readonly Team[] = [
  {
    name: "Chennai Comets",
    players: ["Arvind Raman", "Kabir Sethi", "Dev Malhar", "Rohan Iyengar", "Sameer Quadri", "Nikhil Varma", "Imran Shaikh", "Tarun Bose", "Yusuf Khader", "Pranav Kulkarni", "Joel Mathew"],
  },
  {
    name: "Mumbai Mariners",
    players: ["Aditya Rane", "Farhan Mirza", "Vivaan Kapadia", "Karan Ahuja", "Siddharth Nair", "Manav Gill", "Zaid Ansari", "Harsh Solanki", "Omkar Jadhav", "Ritesh Pawar", "Neel Fernandes"],
  },
  {
    name: "Kolkata Kites",
    players: ["Anirban Dutta", "Ishaan Roy", "Rehan Alam", "Sourav Lahiri", "Mihir Sen", "Abhik Ghosh", "Danish Haque", "Partha Mondal", "Tapan Das", "Shamim Akhtar", "Rudra Pal"],
  },
  {
    name: "Bengaluru Blazers",
    players: ["Chetan Gowda", "Varun Hegde", "Ayaan Khan", "Suhas Rao", "Nitin Shetty", "Akshay Bhat", "Tejas Murthy", "Faizan Pasha", "Girish Naik", "Lokesh Reddy", "Darshan Kamath"],
  },
];

export function findTeam(name: string): Team {
  const team = TEAMS.find((t) => t.name === name);
  if (!team) throw new Error(`Unknown team: ${name}`);
  return team;
}

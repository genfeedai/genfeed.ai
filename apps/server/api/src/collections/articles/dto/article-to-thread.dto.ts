interface TwitterThread {
  order: number;
  content: string;
  characterCount: number;
}

export interface TwitterThreadResponse {
  tweets: TwitterThread[];
  totalTweets: number;
}
